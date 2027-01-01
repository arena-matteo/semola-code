//! The last project (m1-layout-persistence, THINK decisions 9 to 12): `<data>/recent.json` holds
//! the workspace file, or the folders, that were open. Only Rust writes and reads it: opening the
//! project again gives access to its folders without a new choice, so the front end never sends a
//! path to remember and cannot write the file (`Scope::is_protected`).

use crate::renamed::{find_renamed, folder_id, FolderIds};
use crate::{parse_workspace, resolve_folder, Workspace};
use semola_core::fsutil::atomic_write;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::scope::{place_of, Scope, RECENT_FILE};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

/// A larger file is not one of ours.
const MAX_RECENT_BYTES: u64 = 1024 * 1024;

/// What is open: a workspace file with the folders it listed when the user opened it, else the folders of an
/// untitled workspace in the order they were added, else nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Project {
    pub file: Option<String>,
    pub folders: Vec<String>,
}

impl Project {
    /// With the missing folders: the user opened a file that lists them.
    pub fn of_workspace(workspace: &Workspace) -> Self {
        Project {
            file: Some(workspace.path.clone()),
            folders: workspace.folders.iter().map(|f| f.path.clone()).collect(),
        }
    }

    pub fn is_open(&self) -> bool {
        self.file.is_some() || !self.folders.is_empty()
    }

    /// A folder the user chose joins the project. With a workspace file nothing changes until the
    /// file is saved: what is remembered is what the file lists (see [`project_written`]).
    pub fn add_folder(&mut self, folder: &str) {
        if self.file.is_none() && !self.folders.iter().any(|f| f == folder) {
            self.folders.push(folder.to_string());
        }
    }

    pub fn remove_folder(&mut self, folder: &str) {
        if self.file.is_none() {
            self.folders.retain(|f| f != folder);
        }
    }
}

/// The project of a workspace file just written with `json`: the folders it lists, as the window
/// shows them. The disk is not asked.
pub fn project_written(file: &Path, json: &Value) -> Project {
    let base = file.parent().unwrap_or(Path::new(""));
    let listed = json.get("folders").and_then(Value::as_array);
    let paths = listed.into_iter().flatten().filter_map(|f| f.get("path"));
    Project {
        file: Some(file.display().to_string()),
        folders: paths
            .filter_map(Value::as_str)
            .map(|path| resolve_folder(base, path).display().to_string())
            .collect(),
    }
}

impl Workspace {
    /// Makes its folders reachable, as the user chose the file. It does not touch the disk.
    pub fn grant(&self, scope: &Scope) {
        let folders = || self.folders.iter().filter(|f| f.exists);
        scope.add_listed(
            Path::new(&self.path),
            folders().map(|f| PathBuf::from(&f.path)),
        );
        for folder in folders() {
            scope.add_resolved_root(PathBuf::from(&folder.path));
        }
    }

    /// Refuses a file that lists a folder the user did not choose with it, nor saved in it since
    /// (m1-page-limits): it was written in the file after the choice. One that does not exist opens
    /// nothing: it is only shown, and asked about when it is there.
    pub fn check_listed(&self, scope: &Scope) -> Result<(), IpcError> {
        let known = scope.listed(Path::new(&self.path));
        let mut there = self.folders.iter().filter(|f| f.exists);
        match there.find(|f| !is_known(&known, Path::new(&f.path))) {
            None => Ok(()),
            Some(folder) => Err(IpcError::new(
                IpcErrorCode::OutOfScope,
                "the workspace file lists a folder it did not list when it was chosen, open it again",
            )
            .with_path(Path::new(&folder.path))),
        }
    }

    /// What to remember of it, once its folders that exist were checked: with them, the missing ones
    /// that are `known` as the user's.
    pub fn remembered(&self, known: &[PathBuf]) -> Project {
        let there = self.folders.iter().filter(|f| f.exists);
        let there: Vec<_> = there.map(|f| PathBuf::from(&f.path)).collect();
        let known = [known, &there].concat();
        let folders = self.folders.iter().map(|f| PathBuf::from(&f.path));
        Project {
            file: Some(self.path.clone()),
            folders: of_the_user(folders, &known),
        }
    }
}

/// Of the folders a file lists, those that are `known` as the user's. A missing one that is not
/// recognised may be one of theirs written in another way (with other letters), and its drive is
/// needed to tell: then all of theirs that are away stay.
pub fn of_the_user(folders: impl Iterator<Item = PathBuf>, known: &[PathBuf]) -> Vec<String> {
    let (mut kept, mut unsure) = (Vec::new(), false);
    for folder in folders {
        // Known by the name it is written with: it keeps it.
        let place = match known.contains(&folder) {
            true => folder.clone(),
            false => place_of(&folder),
        };
        if is_known(known, &place) {
            if !kept.contains(&place) {
                kept.push(place);
            }
        } else {
            unsure |= fs::canonicalize(&folder).is_err();
        }
    }
    if unsure {
        for folder in known {
            if fs::canonicalize(folder).is_err() && !kept.contains(folder) {
                kept.push(folder.clone());
            }
        }
    }
    kept.iter().map(|f| f.display().to_string()).collect()
}

/// Whether the place is one of these, which may have been missing until now.
fn is_known(known: &[PathBuf], place: &Path) -> bool {
    known.iter().any(|k| k == place)
        || known
            .iter()
            .any(|k| same_place(&k.display().to_string()).is_ok_and(|k| k == place))
}

#[derive(Serialize, Deserialize)]
struct Stored {
    version: u32,
    last: Option<Project>,
    /// The marks of the folders of a project without a file, to find one again when only its name
    /// changed.
    #[serde(default, skip_serializing_if = "FolderIds::is_empty")]
    ids: FolderIds,
}

/// What `recent.json` says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Remembered {
    Project(Project),
    /// Never written, or the project was closed.
    Nothing,
    /// Not readable, or not a file of this app.
    Damaged,
}

fn read_stored(data_dir: &Path) -> Result<Stored, Remembered> {
    let file = match fs::File::open(data_dir.join(RECENT_FILE)) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Err(Remembered::Nothing),
        Err(_) => return Err(Remembered::Damaged),
    };
    let mut bytes = Vec::new();
    if file.take(MAX_RECENT_BYTES).read_to_end(&mut bytes).is_err() {
        return Err(Remembered::Damaged);
    }
    serde_json::from_slice(&bytes).map_err(|_| Remembered::Damaged)
}

/// The marks of the last project's folders; empty when there are none.
pub fn read_ids(data_dir: &Path) -> FolderIds {
    read_stored(data_dir).map(|s| s.ids).unwrap_or_default()
}

pub fn read_recent(data_dir: &Path) -> Remembered {
    let stored = match read_stored(data_dir) {
        Ok(stored) => stored,
        Err(other) => return other,
    };
    let Some(project) = stored.last.filter(Project::is_open) else {
        return Remembered::Nothing;
    };
    let mut paths = project.file.iter().chain(&project.folders);
    if paths.any(|p| !Path::new(p).is_absolute()) {
        return Remembered::Damaged;
    }
    Remembered::Project(project)
}

/// Writes the last project atomically; one that is not open is remembered as closed.
pub fn write_recent(data_dir: &Path, project: &Project, ids: &FolderIds) -> Result<(), IpcError> {
    let path = data_dir.join(RECENT_FILE);
    let stored = Stored {
        version: 1,
        last: project.is_open().then(|| project.clone()),
        ids: ids.clone(),
    };
    let mut text = serde_json::to_string_pretty(&stored)
        .map_err(|e| IpcError::new(IpcErrorCode::Internal, e.to_string()))?;
    text.push('\n');
    atomic_write(&path, text.as_bytes()).map_err(|e| IpcError::from_io(&e, &path))
}

/// A remembered project as it is on the disk now. Nothing is reachable yet: see [`Self::grant`].
#[derive(Debug, Clone, PartialEq)]
pub struct Reopened {
    /// The project to keep as open: its folders in their order, the missing ones included.
    pub project: Project,
    pub workspace: Option<Workspace>,
    pub folders: Vec<String>,
    pub missing: Vec<String>,
    /// The marks of its folders, those of the missing ones as they were.
    pub ids: FolderIds,
}

fn elsewhere(path: &Path) -> IpcError {
    IpcError::new(
        IpcErrorCode::OutOfScope,
        "it changed while the app was closed, open it again",
    )
    .with_path(path)
}

/// A link that leads to itself is a volume mounted in a folder (Windows).
fn leads_to_itself(step: &Path) -> bool {
    fs::canonicalize(step).is_ok_and(|to| {
        let (to, step) = (to.display().to_string(), step.display().to_string());
        to == step || cfg!(windows) && to.to_lowercase() == step.to_lowercase()
    })
}

/// The path as it was remembered, if it still leads to itself. It was canonical: with a link
/// anywhere on the way it leads now to somewhere the user did not choose (`OutOfScope`). The whole
/// text is not compared: the same folder can come back with other letter case or another Unicode
/// form.
pub fn same_place(remembered: &str) -> Result<PathBuf, IpcError> {
    // Without a separator at the end, which hides a link.
    let path: &Path = &Path::new(remembered).components().collect::<PathBuf>();
    let mut all_seen = true;
    for step in path.ancestors() {
        // The root (`/`, a drive, a share) is no link, and on Windows it may not be asked.
        if step.parent().is_none() {
            continue;
        }
        let meta = match fs::symlink_metadata(step) {
            Ok(meta) => meta,
            // A folder above the project that the user may cross but not ask (a company share).
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied && step != path => {
                all_seen = false;
                continue;
            }
            Err(e) => return Err(IpcError::from_io(&e, path)),
        };
        if meta.is_symlink() && !leads_to_itself(step) {
            return Err(elsewhere(path));
        }
    }
    if !all_seen && !leads_to_itself(path) {
        return Err(elsewhere(path));
    }
    fs::canonicalize(path).map_err(|e| IpcError::from_io(&e, path))
}

/// Looks for the project on the disk. It may take long, on a drive that does not answer.
///
/// All or nothing: when a folder leads elsewhere now, or the workspace file lists one that the
/// user has not opened with it, nothing is opened and the error says to open it again. A folder
/// that does not exist is only missing. An error too when nothing is left, or the workspace file
/// cannot be read.
pub fn find_project(project: &Project, ids: &FolderIds) -> Result<Reopened, IpcError> {
    if let Some(file) = &project.file {
        let path = same_place(file)?;
        let text = fs::read_to_string(&path).map_err(|e| IpcError::from_io(&e, &path))?;
        let workspace = parse_workspace(&path, &text)?;
        let known: Vec<_> = project.folders.iter().map(|f| same_place(f)).collect();
        for folder in workspace.folders.iter().filter(|f| f.exists) {
            let place = Path::new(&folder.path);
            if !known.iter().flatten().any(|k| k == place) {
                return Err(elsewhere(place));
            }
        }
        // A missing folder that was not there is shown, and not remembered as the user's.
        let known: Vec<_> = project.folders.iter().map(PathBuf::from).collect();
        let now = workspace.remembered(&known);
        return Ok(Reopened {
            project: now,
            workspace: Some(workspace),
            folders: Vec::new(),
            missing: Vec::new(),
            ids: FolderIds::new(),
        });
    }
    let mut out = Reopened {
        project: Project::default(),
        workspace: None,
        folders: Vec::new(),
        missing: Vec::new(),
        ids: FolderIds::new(),
    };
    for folder in &project.folders {
        let found = match same_place(folder) {
            Ok(path) if path.is_dir() => Some(path),
            Err(e) if e.code == IpcErrorCode::OutOfScope => return Err(e),
            Err(_) => ids
                .get(folder)
                .and_then(|id| find_renamed(Path::new(folder), id))
                // It took the name of another folder of the project: that one is open.
                .filter(|to| !project.folders.iter().any(|f| Path::new(f) == to)),
            Ok(_) => None,
        };
        // The mark is asked only of a folder that has just answered.
        let (path, id, list) = match found {
            Some(path) => (
                path.display().to_string(),
                folder_id(&path),
                &mut out.folders,
            ),
            None => (folder.clone(), ids.get(folder).cloned(), &mut out.missing),
        };
        if !list.contains(&path) {
            list.push(path.clone());
        }
        out.ids.extend(id.map(|id| (path.clone(), id)));
        out.project.add_folder(&path);
    }
    match (out.folders.is_empty(), out.missing.first()) {
        (true, Some(first)) => Err(IpcError::new(
            IpcErrorCode::NotFound,
            "the folder no longer exists",
        )
        .with_path(Path::new(first))),
        _ => Ok(out),
    }
}

impl Reopened {
    /// Makes the project reachable, as when the user chose it. It does not touch the disk.
    pub fn grant(&self, scope: &Scope) {
        if let Some(workspace) = &self.workspace {
            workspace.grant(scope);
            // With the missing ones, which may come back.
            let folders = self.project.folders.iter().map(PathBuf::from);
            scope.add_listed(Path::new(&workspace.path), folders);
        }
        for folder in &self.folders {
            scope.add_resolved_root(PathBuf::from(folder));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;

    fn folder(tmp: &TempDir, name: &str) -> String {
        let path = tmp.path().join(name);
        fs::create_dir_all(&path).unwrap();
        fs::canonicalize(path).unwrap().display().to_string()
    }

    fn find(project: &Project) -> Result<Reopened, IpcError> {
        find_project(project, &FolderIds::new())
    }

    fn untitled(folders: &[&String]) -> Project {
        Project {
            file: None,
            folders: folders.iter().map(|f| f.to_string()).collect(),
        }
    }

    fn of_file(file: String, folders: &[&String]) -> Project {
        Project {
            file: Some(file),
            ..untitled(folders)
        }
    }

    #[test]
    fn recent_round_trip_and_a_closed_project_is_nothing() {
        let tmp = TempDir::new("recent-round");
        assert_eq!(read_recent(tmp.path()), Remembered::Nothing);
        let (a, b) = (folder(&tmp, "a"), folder(&tmp, "b"));
        let project = untitled(&[&b, &a]);
        write_recent(tmp.path(), &project, &FolderIds::new()).unwrap();
        assert_eq!(read_recent(tmp.path()), Remembered::Project(project));
        write_recent(tmp.path(), &Project::default(), &FolderIds::new()).unwrap();
        assert_eq!(read_recent(tmp.path()), Remembered::Nothing);
    }

    #[test]
    fn recent_damaged_or_foreign_files_are_told_apart_from_nothing() {
        let tmp = TempDir::new("recent-damaged");
        for text in [
            "",
            "{",
            "[]",
            r#"{"last": null}"#,
            r#"{"version": 1, "last": {"file": 3}}"#,
            r#"{"version": 1, "last": {"folders": ["relative"]}}"#,
        ] {
            fs::write(tmp.path().join(RECENT_FILE), text).unwrap();
            assert_eq!(read_recent(tmp.path()), Remembered::Damaged, "{text}");
        }
    }

    #[test]
    fn recent_project_follows_its_folders() {
        let mut project = Project::default();
        project.add_folder("/a");
        project.add_folder("/b");
        project.add_folder("/a");
        assert_eq!(project.folders, ["/a", "/b"]);
        project.remove_folder("/a");
        assert_eq!(project.folders, ["/b"]);
        project.remove_folder("/b");
        assert!(!project.is_open());
        // A workspace file keeps its own list.
        let mut named = of_file("/w.semola-workspace".into(), &[&"/a".to_string()]);
        named.add_folder("/b");
        named.remove_folder("/a");
        assert!(named.is_open() && named.folders == ["/a"]);
    }

    #[test]
    fn recent_folders_come_back_and_only_they_are_reachable() {
        let tmp = TempDir::new("recent-find");
        let (a, b) = (folder(&tmp, "a"), folder(&tmp, "b"));
        let base = fs::canonicalize(tmp.path()).unwrap();
        let gone = base.join("gone").display().to_string();
        folder(&tmp, "other");
        let project = untitled(&[&b, &gone, &a]);
        let found = find(&project).unwrap();
        assert_eq!(found.folders, [b.clone(), a.clone()]);
        assert_eq!(found.missing, std::slice::from_ref(&gone));
        // The missing one stays in the project, in its place.
        assert_eq!(found.project, project);
        let data = TempDir::new("recent-find-data");
        let scope = Scope::new(data.path());
        found.grant(&scope);
        assert_eq!(scope.roots(), [PathBuf::from(&b), PathBuf::from(&a)]);
        assert!(scope.check(&tmp.path().join("a/new.txt")).is_ok());
        assert!(scope.check(&tmp.path().join("other")).is_err());
        assert!(scope.check(tmp.path()).is_err());
        // Nothing left, or a file in the place of the folder.
        fs::write(tmp.path().join("file"), "x").unwrap();
        let file = base.join("file").display().to_string();
        let error = find(&untitled(&[&gone, &file])).unwrap_err();
        assert_eq!(error.code, IpcErrorCode::NotFound);
        assert_eq!(error.path, Some(gone));
    }

    #[test]
    fn recent_workspace_file_comes_back_with_its_folders() {
        let tmp = TempDir::new("recent-file");
        let a = folder(&tmp, "a");
        let base = fs::canonicalize(tmp.path()).unwrap();
        let file = base.join("w.semola-workspace");
        let text = r#"{"folders": [{"path": "a"}, {"path": "x/../usb"}]}"#;
        fs::write(&file, text).unwrap();
        fs::create_dir(base.join("x")).unwrap();
        // As the user opens it, with the drive of the second folder off.
        let project = Project::of_workspace(&parse_workspace(&file, text).unwrap());
        assert_eq!(project.folders.len(), 2);
        let roots = |project: &Project| {
            let found = find(project).unwrap();
            assert_eq!(found.workspace.as_ref().unwrap().folders.len(), 2);
            let scope = Scope::new(&base.join("data"));
            found.grant(&scope);
            assert!(scope.check_workspace(&file).is_ok());
            (scope.roots(), found.project)
        };
        assert_eq!(roots(&project), (vec![PathBuf::from(&a)], project.clone()));
        // The drive is back: its folder is open, and remembered as the window shows it.
        let usb = folder(&tmp, "usb");
        let (open, now) = roots(&project);
        assert_eq!(open, [PathBuf::from(&a), PathBuf::from(&usb)]);
        assert_eq!(now.folders, [a, usb]);
        // A folder written in the file while the app was closed: the user opens it, not the start.
        folder(&tmp, "new");
        fs::write(&file, text.replace("x/../usb", "new")).unwrap();
        let error = find(&project).unwrap_err();
        assert_eq!(error.code, IpcErrorCode::OutOfScope);
        assert_eq!(error.path, Some(base.join("new").display().to_string()));
        fs::write(&file, "{").unwrap();
        assert_eq!(find(&project).unwrap_err().code, IpcErrorCode::Io);
        fs::remove_file(&file).unwrap();
        let error = find(&project).unwrap_err();
        assert_eq!(error.code, IpcErrorCode::NotFound);
    }

    #[cfg(unix)]
    #[test]
    fn recent_folder_replaced_by_a_link_does_not_open() {
        use std::os::unix::fs::symlink;
        let tmp = TempDir::new("recent-link");
        let (a, b, secret) = (folder(&tmp, "a"), folder(&tmp, "b"), folder(&tmp, "secret"));
        let list = format!("{b}/w.semola-workspace");
        fs::write(&list, r#"{"folders": [{"path": "../a"}]}"#).unwrap();
        fs::write(format!("{secret}/w.semola-workspace"), "{}").unwrap();
        fs::remove_dir(&a).unwrap();
        symlink(&secret, &a).unwrap();
        let refused = |project: Project| {
            let error = find(&project).unwrap_err();
            assert_eq!(error.code, IpcErrorCode::OutOfScope, "{project:?}");
        };
        // Alone, with a folder that is still there, above a workspace file, listed in one.
        refused(untitled(&[&a]));
        refused(untitled(&[&b, &a]));
        refused(of_file(format!("{a}/w.semola-workspace"), &[]));
        refused(of_file(list.clone(), &[&a]));
        // The user opened the file with the link already there: remembered is where it leads.
        assert!(find(&of_file(list, &[&secret])).is_ok());
    }

    /// A junction is a link as well; a volume mounted in a folder needs a disk to be tried.
    #[cfg(windows)]
    #[test]
    fn recent_folder_replaced_by_a_junction_does_not_open() {
        let tmp = TempDir::new("recent-junction");
        let (a, secret) = (folder(&tmp, "a"), folder(&tmp, "secret"));
        assert_eq!(
            find(&untitled(&[&a.to_uppercase()])).unwrap().folders,
            std::slice::from_ref(&a)
        );
        fs::remove_dir(&a).unwrap();
        let plain = |p: &str| p.trim_start_matches(r"\\?\").to_string();
        let made = std::process::Command::new("cmd")
            .args(["/C", "mklink", "/J", &plain(&a), &plain(&secret)])
            .output()
            .unwrap();
        assert!(made.status.success(), "{made:?}");
        let error = find(&untitled(&[&a])).unwrap_err();
        assert_eq!(error.code, IpcErrorCode::OutOfScope);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn recent_folder_comes_back_in_another_unicode_form_or_letter_case() {
        let tmp = TempDir::new("recent-forms");
        let base = fs::canonicalize(tmp.path()).unwrap();
        fs::create_dir(base.join("Cafe\u{301}")).unwrap();
        for name in ["Caf\u{e9}", "cafe\u{301}"] {
            let remembered = base.join(name).display().to_string();
            assert_eq!(find(&untitled(&[&remembered])).unwrap().folders.len(), 1);
        }
    }

    #[test]
    fn recent_folder_with_another_name_comes_back_under_it() {
        let tmp = TempDir::new("recent-renamed");
        let (a, b) = (folder(&tmp, "a"), folder(&tmp, "b"));
        let ids: FolderIds = [&a, &b]
            .map(|f| (f.clone(), folder_id(Path::new(f)).unwrap()))
            .into();
        let project = untitled(&[&a, &b]);
        write_recent(tmp.path(), &project, &ids).unwrap();
        assert_eq!(
            read_recent(tmp.path()),
            Remembered::Project(project.clone())
        );
        assert_eq!(read_ids(tmp.path()), ids);
        let new = Path::new(&a).with_file_name("new").display().to_string();
        fs::rename(&a, &new).unwrap();
        let found = find_project(&project, &ids).unwrap();
        assert_eq!(found.project, untitled(&[&new, &b]));
        assert_eq!((found.folders.len(), found.missing.len()), (2, 0));
        // It has the name of another folder of the project now: it stays, as missing.
        fs::remove_dir(&b).unwrap();
        fs::rename(&new, &b).unwrap();
        let found = find_project(&project, &ids).unwrap();
        assert_eq!(
            (found.folders, found.missing),
            (vec![b.clone()], vec![a.clone()])
        );
        assert_eq!(found.project, project);
        // Without its mark, as in a file of before, it is missing.
        assert_eq!(find(&project).unwrap().missing, [a]);
    }
}
