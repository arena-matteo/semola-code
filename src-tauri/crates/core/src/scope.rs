//! The session's path scope: which paths the commands may touch. Every module that reads or
//! writes a path the front end sent checks it here first.

use crate::ipc_error::{IpcError, IpcErrorCode};
use crate::jsonc::strip_jsonc;
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// The file of the data directory that holds the last project (m1-layout-persistence). It decides
/// which folders the next start makes reachable, so the commands never touch it.
pub const RECENT_FILE: &str = "recent.json";
/// The file of the data directory that holds the size and place of the window (m1-remember-session):
/// only Rust writes it.
pub const WINDOW_FILE: &str = "window.json";
const PROTECTED: &[&str] = &[RECENT_FILE, WINDOW_FILE];

/// Paths the commands may touch: the data dir, the files the user picked in an OS dialog (or
/// named on the command line) during this session, and everything inside the root folders of
/// the workspace (m1-explorer-multiroot). Paths are compared in canonical form, so `..` and
/// symbolic links are resolved before the check: a link inside a root that points outside it
/// is out of scope.
#[derive(Debug)]
pub struct Scope {
    data_dir: PathBuf,
    picked: Mutex<HashSet<PathBuf>>,
    roots: Mutex<Vec<PathBuf>>,
    /// The workspace files the user chose: only these open, since each one adds root folders. With
    /// each, the folders it may open (m1-page-limits): see [`Scope::choose_workspace`].
    workspaces: Mutex<HashMap<PathBuf, Vec<PathBuf>>>,
}

/// Joins a path written in a workspace file (relative to the file's folder, `/` or `\`) to that
/// folder.
pub fn resolve_folder(base: &Path, written: &str) -> PathBuf {
    let normalized: PathBuf = if cfg!(windows) {
        PathBuf::from(written.replace('/', "\\"))
    } else {
        PathBuf::from(written)
    };
    if normalized.is_absolute() {
        normalized
    } else {
        base.join(normalized)
    }
}

/// The one way to write a place that may not exist: canonical as far as it exists, then the rest
/// with no `..` and no link. So a folder has the same name before its drive goes away and after.
pub fn place_of(path: &Path) -> PathBuf {
    // As many links as a system follows before it gives up: they may go round in a circle.
    place_through(path, &mut 40)
}

fn place_through(path: &Path, links: &mut u32) -> PathBuf {
    if let Ok(place) = fs::canonicalize(path) {
        return place;
    }
    match (path.parent(), path.components().next_back()) {
        (Some(parent), Some(Component::Normal(name))) => {
            let parent = place_through(parent, links);
            let place = parent.join(name);
            match fs::read_link(&place) {
                Ok(target) if *links > 0 => {
                    *links -= 1;
                    place_through(&parent.join(target), links)
                }
                _ => place,
            }
        }
        (Some(parent), Some(Component::ParentDir)) => {
            let mut place = place_through(parent, links);
            place.pop();
            place
        }
        _ => verbatim_root(path),
    }
}

/// The root of a drive or share that is not there, as Windows writes the canonical ones.
fn verbatim_root(path: &Path) -> PathBuf {
    use std::path::Prefix;
    match path.components().next() {
        Some(Component::Prefix(prefix)) => match prefix.kind() {
            Prefix::Disk(letter) => {
                PathBuf::from(format!(r"\\?\{}:\", letter.to_ascii_uppercase() as char))
            }
            Prefix::UNC(server, share) => PathBuf::from(format!(
                r"\\?\UNC\{}\{}\",
                server.to_string_lossy(),
                share.to_string_lossy()
            )),
            _ => path.to_path_buf(),
        },
        _ => path.to_path_buf(),
    }
}

/// The folders a workspace file lists now; none when it cannot be read. One written with other
/// letters than the disk's is there twice: when it goes away, only what is written is left.
fn listed_folders(file: &Path) -> Vec<PathBuf> {
    let text = fs::read_to_string(file).unwrap_or_default();
    let json: Value = serde_json::from_str(&strip_jsonc(&text)).unwrap_or_default();
    let base = file.parent().unwrap_or(Path::new(""));
    let list = json.get("folders").and_then(Value::as_array);
    let paths = list.into_iter().flatten().filter_map(|f| f.get("path"));
    let mut listed = Vec::new();
    for written in paths.filter_map(Value::as_str) {
        let folder = resolve_folder(base, written);
        let as_written = match (folder.parent(), folder.file_name()) {
            (Some(parent), Some(name)) => Some(place_of(parent).join(name)),
            _ => None,
        };
        for place in std::iter::once(place_of(&folder)).chain(as_written) {
            if !listed.contains(&place) {
                listed.push(place);
            }
        }
    }
    listed
}

/// Canonical form of `path`. A file that does not exist yet (a Save target) is its canonical
/// parent plus its name. Relative paths and `..` in a missing tail are refused.
pub fn canonical(path: &Path) -> Result<PathBuf, IpcError> {
    let out_of_scope = |why: &str| IpcError::new(IpcErrorCode::OutOfScope, why).with_path(path);
    if !path.is_absolute() {
        return Err(out_of_scope("path is not absolute"));
    }
    match fs::canonicalize(path) {
        Ok(p) => Ok(p),
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            let name = match path.components().next_back() {
                Some(Component::Normal(name)) => name,
                _ => return Err(out_of_scope("path has no file name")),
            };
            let parent = path
                .parent()
                .ok_or_else(|| out_of_scope("path has no parent"))?;
            let parent = fs::canonicalize(parent).map_err(|e| IpcError::from_io(&e, parent))?;
            Ok(parent.join(name))
        }
        Err(e) => Err(IpcError::from_io(&e, path)),
    }
}

impl Scope {
    pub fn new(data_dir: &Path) -> Self {
        Scope {
            data_dir: fs::canonicalize(data_dir).unwrap_or_else(|_| data_dir.to_path_buf()),
            picked: Mutex::new(HashSet::new()),
            roots: Mutex::new(Vec::new()),
            workspaces: Mutex::new(HashMap::new()),
        }
    }

    /// Adds a root folder the user chose (folder dialog, a workspace file they opened, the
    /// command line); returns its canonical form. Not a folder: `InvalidName`.
    pub fn add_root(&self, path: &Path) -> Result<PathBuf, IpcError> {
        let path = canonical(path)?;
        let meta = fs::metadata(&path).map_err(|e| IpcError::from_io(&e, &path))?;
        if !meta.is_dir() {
            return Err(IpcError::new(IpcErrorCode::InvalidName, "not a folder").with_path(&path));
        }
        let mut roots = self.roots.lock().unwrap_or_else(|e| e.into_inner());
        if !roots.contains(&path) {
            roots.push(path.clone());
        }
        Ok(path)
    }

    /// Adds a root folder that is known to be a folder and canonical; it does not touch the disk.
    pub fn add_resolved_root(&self, root: PathBuf) {
        let mut roots = self.roots.lock().unwrap_or_else(|e| e.into_inner());
        if !roots.contains(&root) {
            roots.push(root);
        }
    }

    /// Whether a path is [`RECENT_FILE`] or [`WINDOW_FILE`], however it is written. A file that
    /// exists is asked to the disk; for the others the name is compared without letter case, and
    /// without what a file system may ignore or drop (accents, invisible characters, a stream after
    /// it on Windows).
    pub fn is_protected(&self, path: &Path) -> bool {
        let place = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
        [place.as_path(), path].iter().any(|path| {
            let name = path.file_name().unwrap_or_default().to_string_lossy();
            let name = if cfg!(windows) {
                name.split(':').next().unwrap_or(&name)
            } else {
                &name
            };
            let plain: String = name
                .chars()
                .filter(|c| c.is_alphanumeric() || *c == '.')
                .flat_map(char::to_uppercase)
                .collect();
            path.parent() == Some(self.data_dir.as_path())
                && PROTECTED
                    .iter()
                    .any(|file| plain.trim_end_matches('.').eq_ignore_ascii_case(file))
        })
    }

    /// Removes a root folder; true when it was one. Files opened from it stay reachable. A link is
    /// never a root: removing it leaves the folder it leads to.
    pub fn remove_root(&self, path: &Path) -> bool {
        let link = std::fs::symlink_metadata(path).is_ok_and(|m| m.is_symlink());
        let wanted = match canonical(path) {
            Ok(place) if !link => place,
            _ => path.to_path_buf(),
        };
        let mut roots = self.roots.lock().unwrap_or_else(|e| e.into_inner());
        let before = roots.len();
        roots.retain(|root| root != &wanted && root.as_path() != path);
        roots.len() != before
    }

    /// A workspace folder has another name now (it is the same folder); no disk access.
    pub fn rename_root(&self, from: &Path, to: PathBuf) {
        let mut roots = self.roots.lock().unwrap_or_else(|e| e.into_inner());
        roots.retain(|root| root != from && *root != to);
        roots.push(to);
    }

    /// Removes every root folder (Close Workspace).
    pub fn clear_roots(&self) {
        self.roots.lock().unwrap_or_else(|e| e.into_inner()).clear();
    }

    /// The root folders, in the order they were added.
    pub fn roots(&self) -> Vec<PathBuf> {
        self.roots.lock().unwrap_or_else(|e| e.into_inner()).clone()
    }

    /// Whether a canonical path is a root folder or inside one.
    pub fn in_roots(&self, canonical: &Path) -> bool {
        self.roots
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .any(|root| canonical.starts_with(root))
    }

    /// Keeps a file reachable on its own (a file opened from a root stays so after the root is
    /// removed).
    pub fn keep(&self, canonical: &Path) {
        self.picked
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(canonical.to_path_buf());
    }

    /// A workspace file the user chose (its dialog, the command line). The folders it lists now are
    /// the ones it may open: one written in it later is not the user's choice.
    pub fn choose_workspace(&self, canonical: &Path) {
        let listed = listed_folders(canonical);
        self.keep(canonical);
        self.lock_workspaces()
            .insert(canonical.to_path_buf(), listed);
    }

    /// A file the user chose to write a workspace in. What it lists now is not their choice: it may
    /// open nothing more than before, until it is written.
    pub fn choose_workspace_target(&self, canonical: &Path) {
        self.add_listed(canonical, []);
    }

    /// The folders a chosen workspace file may open from now on: those it was just written with.
    pub fn set_listed(&self, canonical: &Path, folders: Vec<PathBuf>) {
        self.keep(canonical);
        self.lock_workspaces()
            .insert(canonical.to_path_buf(), folders);
    }

    /// A workspace file already chosen may open these folders too; no disk access.
    pub fn add_listed(&self, canonical: &Path, folders: impl IntoIterator<Item = PathBuf>) {
        self.keep(canonical);
        let mut workspaces = self.lock_workspaces();
        let listed = workspaces.entry(canonical.to_path_buf()).or_default();
        for folder in folders {
            if !listed.contains(&folder) {
                listed.push(folder);
            }
        }
    }

    /// The folders a chosen workspace file may open.
    pub fn listed(&self, canonical: &Path) -> Vec<PathBuf> {
        let workspaces = self.lock_workspaces();
        workspaces.get(canonical).cloned().unwrap_or_default()
    }

    fn lock_workspaces(&self) -> MutexGuard<'_, HashMap<PathBuf, Vec<PathBuf>>> {
        self.workspaces.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// The canonical path of a workspace file the user chose, else `OutOfScope`: being able to
    /// write a file is not enough to open the folders it lists.
    pub fn check_workspace(&self, path: &Path) -> Result<PathBuf, IpcError> {
        let canonical = self.check(path)?;
        let chosen = self.lock_workspaces().contains_key(&canonical);
        if chosen {
            Ok(canonical)
        } else {
            Err(IpcError::new(
                IpcErrorCode::OutOfScope,
                "not a workspace file that was chosen in its dialog",
            )
            .with_path(path))
        }
    }

    /// Adds a path the user picked in an OS dialog; returns its canonical form.
    pub fn allow(&self, path: &Path) -> Result<PathBuf, IpcError> {
        let path = canonical(path)?;
        self.picked
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(path.clone());
        Ok(path)
    }

    /// The canonical path if it is in scope, else `OutOfScope`.
    pub fn check(&self, path: &Path) -> Result<PathBuf, IpcError> {
        let canonical = canonical(path)?;
        let picked = self
            .picked
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .contains(&canonical);
        let inside = canonical.starts_with(&self.data_dir) || self.in_roots(&canonical);
        if picked || (inside && !self.is_protected(&canonical)) {
            Ok(canonical)
        } else {
            Err(IpcError::new(
                IpcErrorCode::OutOfScope,
                "not a file picked in a dialog, inside a workspace folder or inside the data directory",
            )
            .with_path(path))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data_dir::test_support::TempDir;

    fn scope_with(tmp: &TempDir, roots: &[&str]) -> Scope {
        let data = tmp.path().join("data");
        fs::create_dir_all(&data).unwrap();
        let scope = Scope::new(&data);
        for root in roots {
            scope.add_root(&tmp.path().join(root)).unwrap();
        }
        scope
    }

    fn touch(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "x").unwrap();
    }

    #[test]
    fn the_last_project_is_out_of_reach_unless_the_user_picks_it() {
        let tmp = TempDir::new("scope-recent");
        // The data directory is inside a workspace folder, as in a portable installation.
        let scope = scope_with(&tmp, &["."]);
        let recent = tmp.path().join("data").join(RECENT_FILE);
        let refused = |path: &Path| scope.check(path).is_err();
        assert!(refused(&recent));
        assert!(refused(&tmp.path().join("data/RECENT.json")));
        assert!(refused(&tmp.path().join("data/x/../recent.json")));
        assert!(scope.check(&tmp.path().join("data/settings.json")).is_ok());
        assert!(scope.check(&tmp.path().join("recent.json")).is_ok());
        touch(&recent);
        assert!(refused(&recent));
        #[cfg(windows)]
        assert!(refused(&tmp.path().join("data/recent.json::$DATA")));
        #[cfg(unix)]
        {
            let link = tmp.path().join("link.json");
            std::os::unix::fs::symlink(&recent, &link).unwrap();
            assert!(refused(&link));
        }
        scope.allow(&recent).unwrap();
        assert!(scope.check(&recent).is_ok());
    }

    #[test]
    fn roots_widen_the_scope_and_dot_dot_cannot_leave_them() {
        let tmp = TempDir::new("ws-scope");
        touch(&tmp.path().join("a/inside.txt"));
        touch(&tmp.path().join("secret.txt"));
        touch(&tmp.path().join("b/other.txt"));
        let scope = scope_with(&tmp, &["a"]);
        assert!(scope.check(&tmp.path().join("a/inside.txt")).is_ok());
        assert!(scope.check(&tmp.path().join("a/new.txt")).is_ok()); // a Save target
        for outside in [
            "a/../secret.txt",
            "a/../b/other.txt",
            "secret.txt",
            "a/../b/new.txt",
        ] {
            let err = scope.check(&tmp.path().join(outside)).unwrap_err();
            assert_eq!(err.code, IpcErrorCode::OutOfScope, "{outside}");
        }
        // A folder whose name starts like the root's is not inside it.
        touch(&tmp.path().join("ab/x.txt"));
        assert!(scope.check(&tmp.path().join("ab/x.txt")).is_err());
        assert_eq!(
            scope
                .add_root(&tmp.path().join("secret.txt"))
                .unwrap_err()
                .code,
            IpcErrorCode::InvalidName
        );
        assert!(scope.add_root(&tmp.path().join("missing")).is_err());
    }

    #[test]
    fn removing_a_root_keeps_the_files_opened_from_it() {
        let tmp = TempDir::new("ws-remove");
        touch(&tmp.path().join("a/opened.txt"));
        touch(&tmp.path().join("a/never.txt"));
        let scope = scope_with(&tmp, &["a"]);
        let opened = scope.check(&tmp.path().join("a/opened.txt")).unwrap();
        scope.keep(&opened);
        assert_eq!(scope.roots().len(), 1);
        assert!(scope.remove_root(&tmp.path().join("a")));
        assert!(!scope.remove_root(&tmp.path().join("a")));
        #[cfg(unix)]
        {
            // A folder that was missing and is a link now, to one that is open.
            let open = scope.add_root(&tmp.path().join("a")).unwrap();
            let link = tmp.path().join("link");
            std::os::unix::fs::symlink(&open, &link).unwrap();
            assert!(!scope.remove_root(&link));
            assert_eq!(scope.roots(), std::slice::from_ref(&open));
            assert!(scope.remove_root(&open));
        }
        assert!(scope.roots().is_empty());
        assert!(scope.check(&tmp.path().join("a/opened.txt")).is_ok());
        assert!(scope.check(&tmp.path().join("a/never.txt")).is_err());
        scope.add_root(&tmp.path().join("a")).unwrap();
        scope.add_root(&tmp.path().join("a")).unwrap(); // once
        assert_eq!(scope.roots().len(), 1);
        scope.clear_roots();
        assert!(scope.roots().is_empty());
    }

    #[test]
    fn only_a_chosen_workspace_file_can_be_opened() {
        let tmp = TempDir::new("scope-workspace");
        fs::create_dir_all(tmp.path().join("a")).unwrap();
        let scope = scope_with(&tmp, &["a"]);
        // Reachable as any file: in a folder, in the data directory, picked with Open File.
        let files = ["a/w.x", "data/w.x", "w.x"].map(|name| tmp.path().join(name));
        for file in &files {
            fs::write(file, "{}").unwrap();
        }
        scope.allow(&files[2]).unwrap();
        for file in &files {
            assert!(scope.check(file).is_ok());
            let error = scope.check_workspace(file).unwrap_err();
            assert_eq!(error.code, IpcErrorCode::OutOfScope);
        }
        let chosen = canonical(&files[0]).unwrap();
        scope.choose_workspace(&chosen);
        assert_eq!(scope.check_workspace(&files[0]).unwrap(), chosen);
        // Also when its folder is closed, to read it again after an edit.
        scope.clear_roots();
        assert!(scope.check_workspace(&files[0]).is_ok());
        assert!(scope.check_workspace(&files[1]).is_err());
    }

    #[test]
    fn a_chosen_workspace_file_keeps_the_folders_it_listed_then() {
        let tmp = TempDir::new("scope-listed");
        let scope = scope_with(&tmp, &[]);
        let base = canonical(tmp.path()).unwrap();
        fs::create_dir(base.join("a")).unwrap();
        let file = base.join("w.x");
        let text = r#"{"folders": [{"path": "./a"}, {"path": "gone"}, {"name": "x"}, 1]} // mine"#;
        fs::write(&file, text).unwrap();
        assert!(scope.listed(&file).is_empty());
        scope.choose_workspace(&file);
        assert_eq!(scope.listed(&file), [base.join("a"), base.join("gone")]);
        fs::write(&file, r#"{"folders": [{"path": ".."}]}"#).unwrap();
        assert_eq!(scope.listed(&file), [base.join("a"), base.join("gone")]);
        scope.add_listed(&file, [base.join("a"), base.join("b")]);
        assert_eq!(scope.listed(&file).len(), 3);
        // Chosen again: what it lists now. One that is not there yet, or is broken, lists nothing.
        scope.choose_workspace(&file);
        assert_eq!(scope.listed(&file), [base.parent().unwrap()]);
        fs::write(&file, "{").unwrap();
        for file in [file, base.join("new.x")] {
            scope.choose_workspace(&file);
            assert!(scope.listed(&file).is_empty());
            assert!(scope.check_workspace(&file).is_ok());
        }
    }

    #[test]
    fn a_file_chosen_to_be_written_opens_nothing_of_what_it_listed() {
        let tmp = TempDir::new("scope-target");
        let scope = scope_with(&tmp, &[]);
        let base = canonical(tmp.path()).unwrap();
        let file = base.join("w.x");
        fs::write(&file, r#"{"folders": [{"path": "/"}]}"#).unwrap();
        scope.choose_workspace_target(&file);
        assert!(scope.check_workspace(&file).is_ok());
        assert!(scope.listed(&file).is_empty());
        // The open file, written again: what it may open stays, until it is written.
        scope.set_listed(&file, vec![base.join("a")]);
        scope.choose_workspace_target(&file);
        assert_eq!(scope.listed(&file), [base.join("a")]);
    }

    #[test]
    fn a_place_has_one_name_there_or_not() {
        let tmp = TempDir::new("scope-place");
        let base = canonical(tmp.path()).unwrap();
        fs::create_dir_all(base.join("w")).unwrap();
        let written = ["x/y", "w/../x/y", "w/./../x/z/../y", "gone/../x/y"];
        for there in [false, true] {
            for path in written.iter().take(if there { 2 } else { 4 }) {
                assert_eq!(
                    place_of(&base.join(path)),
                    base.join("x/y"),
                    "{path} {there}"
                );
            }
            fs::create_dir_all(base.join("x/y")).unwrap();
        }
        #[cfg(windows)]
        {
            let gone = place_of(Path::new(r"B:\a\..\x"));
            assert_eq!(gone, Path::new(r"\\?\B:\x"));
            let share = place_of(Path::new(r"\\no-such-server.invalid\s\x"));
            let canonical = Path::new(r"\\?\UNC\no-such-server.invalid\s\x");
            assert_eq!(share, canonical);
        }
        #[cfg(unix)]
        {
            let file = base.join("w/p.x");
            std::os::unix::fs::symlink(base.join("x"), base.join("link")).unwrap();
            fs::write(&file, r#"{"folders": [{"path": "../link"}]}"#).unwrap();
            let scope = scope_with(&tmp, &[]);
            scope.choose_workspace(&file);
            assert_eq!(scope.listed(&file), [base.join("x"), base.join("link")]);
            fs::remove_dir_all(base.join("x")).unwrap();
            assert_eq!(place_of(&base.join("link/y")), base.join("x/y"));
            std::os::unix::fs::symlink(base.join("two"), base.join("one")).unwrap();
            std::os::unix::fs::symlink(base.join("one"), base.join("two")).unwrap();
            assert!(place_of(&base.join("one")).starts_with(&base));
        }
    }

    #[test]
    fn the_last_project_is_protected_in_every_spelling() {
        let tmp = TempDir::new("scope-spelling");
        let scope = scope_with(&tmp, &[]);
        let data = canonical(&tmp.path().join("data")).unwrap();
        let names = [
            "recent.json",
            "RECENT.JSON",
            "recent.j\u{17f}on",
            "re\u{200b}cent.json",
            "recent.json.",
            "window.json",
            "Window.JSON",
        ];
        // Before the file exists, and after.
        for _ in 0..2 {
            for name in names {
                assert!(scope.is_protected(&data.join(name)), "{name:?}");
                assert!(scope.check(&data.join(name)).is_err(), "{name:?}");
            }
            fs::write(data.join(RECENT_FILE), "{}").unwrap();
            fs::write(data.join(WINDOW_FILE), "{}").unwrap();
        }
        for name in [
            "recent2.json",
            "settings.json",
            "session.json",
            "state/recent.json",
        ] {
            assert!(!scope.is_protected(&data.join(name)), "{name}");
        }
    }
}
