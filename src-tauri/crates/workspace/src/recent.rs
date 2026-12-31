//! The last project (m1-layout-persistence, THINK decisions 9 to 12): `<data>/recent.json` holds
//! the workspace file, or the folders, that were open. Only Rust writes and reads it: opening the
//! project again gives access to its folders without a new choice, so the front end never sends a
//! path to remember and cannot write the file (`Scope::is_protected`).

use crate::{parse_known_workspace, Workspace};
use semola_core::fsutil::atomic_write;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::scope::{Scope, RECENT_FILE};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

/// A larger file is not one of ours.
const MAX_RECENT_BYTES: u64 = 1024 * 1024;

/// What is open: a workspace file with the folders that were open from it, else the folders of an
/// untitled workspace in the order they were added, else nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Project {
    pub file: Option<String>,
    pub folders: Vec<String>,
}

impl Project {
    /// The folders that do not exist are left out: they were not opened.
    pub fn of_workspace(workspace: &Workspace) -> Self {
        let open = workspace.folders.iter().filter(|f| f.exists);
        Project {
            file: Some(workspace.path.clone()),
            folders: open.map(|f| f.path.clone()).collect(),
        }
    }

    pub fn is_open(&self) -> bool {
        self.file.is_some() || !self.folders.is_empty()
    }

    /// A folder the user chose joins the project.
    pub fn add_folder(&mut self, folder: &str) {
        if !self.folders.iter().any(|f| f == folder) {
            self.folders.push(folder.to_string());
        }
    }

    pub fn remove_folder(&mut self, folder: &str) {
        self.folders.retain(|f| f != folder);
    }
}

#[derive(Serialize, Deserialize)]
struct Stored {
    version: u32,
    last: Option<Project>,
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

pub fn read_recent(data_dir: &Path) -> Remembered {
    let file = match fs::File::open(data_dir.join(RECENT_FILE)) {
        Ok(file) => file,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Remembered::Nothing,
        Err(_) => return Remembered::Damaged,
    };
    let mut bytes = Vec::new();
    if file.take(MAX_RECENT_BYTES).read_to_end(&mut bytes).is_err() {
        return Remembered::Damaged;
    }
    let Ok(stored) = serde_json::from_slice::<Stored>(&bytes) else {
        return Remembered::Damaged;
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
pub fn write_recent(data_dir: &Path, project: &Project) -> Result<(), IpcError> {
    let path = data_dir.join(RECENT_FILE);
    let stored = Stored {
        version: 1,
        last: project.is_open().then(|| project.clone()),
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
}

/// The path as it was remembered, if it still leads to itself. It was canonical: with a link
/// anywhere on the way it leads now to somewhere the user did not choose. The text is not compared:
/// the same folder can come back with other letter case or another Unicode form.
fn same_place(remembered: &str) -> io::Result<PathBuf> {
    for step in Path::new(remembered).ancestors() {
        // The root (`/`, a drive, a share) is no link, and on Windows it may not be asked.
        if step.parent().is_some() && fs::symlink_metadata(step)?.is_symlink() {
            return Err(io::Error::new(
                io::ErrorKind::NotFound,
                "it leads to another place now",
            ));
        }
    }
    fs::canonicalize(remembered)
}

/// Looks for the project on the disk. It may take long, on a drive that does not answer. An error
/// when nothing is left of it, or its workspace file cannot be read.
pub fn find_project(project: &Project) -> Result<Reopened, IpcError> {
    if let Some(file) = &project.file {
        let written = Path::new(file);
        let path = same_place(file).map_err(|e| IpcError::from_io(&e, written))?;
        let text = fs::read_to_string(&path).map_err(|e| IpcError::from_io(&e, &path))?;
        let known: Vec<_> = project
            .folders
            .iter()
            .filter_map(|f| same_place(f).ok())
            .collect();
        let workspace = parse_known_workspace(&path, &text, Some(&known))?;
        return Ok(Reopened {
            // All the folders stay remembered, as a drive may be connected again.
            project: Project {
                file: Some(workspace.path.clone()),
                folders: project.folders.clone(),
            },
            workspace: Some(workspace),
            folders: Vec::new(),
            missing: Vec::new(),
        });
    }
    let mut out = Reopened {
        project: Project::default(),
        workspace: None,
        folders: Vec::new(),
        missing: Vec::new(),
    };
    for folder in &project.folders {
        let (path, list) = match same_place(folder) {
            Ok(path) if path.is_dir() => (path.display().to_string(), &mut out.folders),
            _ => (folder.clone(), &mut out.missing),
        };
        if !list.contains(&path) {
            list.push(path.clone());
        }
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
    /// The folders that the workspace file lists and that were not opened.
    pub fn closed(&self) -> Vec<String> {
        let listed = self.workspace.iter().flat_map(|w| &w.folders);
        listed
            .filter(|f| !f.exists)
            .map(|f| f.path.clone())
            .collect()
    }

    /// Makes the project reachable, as when the user chose it. It does not touch the disk.
    pub fn grant(&self, scope: &Scope) {
        if let Some(workspace) = &self.workspace {
            scope.keep(Path::new(&workspace.path));
            for folder in workspace.folders.iter().filter(|f| f.exists) {
                scope.add_resolved_root(PathBuf::from(&folder.path));
            }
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
        write_recent(tmp.path(), &project).unwrap();
        assert_eq!(read_recent(tmp.path()), Remembered::Project(project));
        write_recent(tmp.path(), &Project::default()).unwrap();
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
        assert!(of_file("/w.semola-workspace".into(), &[]).is_open());
    }

    #[test]
    fn recent_folders_come_back_and_only_they_are_reachable() {
        let tmp = TempDir::new("recent-find");
        let (a, b) = (folder(&tmp, "a"), folder(&tmp, "b"));
        let gone = tmp.path().join("gone").display().to_string();
        folder(&tmp, "other");
        let project = untitled(&[&b, &gone, &a]);
        let found = find_project(&project).unwrap();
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
        let file = tmp.path().join("file").display().to_string();
        let error = find_project(&untitled(&[&gone, &file])).unwrap_err();
        assert_eq!(error.code, IpcErrorCode::NotFound);
        assert_eq!(error.path, Some(gone));
    }

    #[test]
    fn recent_workspace_file_comes_back_with_its_folders() {
        let tmp = TempDir::new("recent-file");
        let a = folder(&tmp, "a");
        folder(&tmp, "new");
        let base = fs::canonicalize(tmp.path()).unwrap();
        let file = base.join("w.semola-workspace");
        let text = r#"{"folders": [{"path": "a"}, {"path": "gone"}, {"path": "./new"}]}"#;
        fs::write(&file, text).unwrap();
        let project = of_file(file.display().to_string(), &[&a]);
        let found = find_project(&project).unwrap();
        assert_eq!(found.project, project);
        let data = TempDir::new("recent-file-data");
        let scope = Scope::new(data.path());
        found.grant(&scope);
        assert_eq!(scope.roots(), [PathBuf::from(a)]);
        assert!(scope.check(&file).is_ok());
        // Written in the file while the app was closed: listed, but the user did not open it.
        let folders = found.workspace.unwrap().folders;
        let shown: Vec<_> = folders.iter().map(|f| (f.path.clone(), f.exists)).collect();
        let at = |name: &str| base.join(name).display().to_string();
        let expected = [("a", true), ("gone", false), ("new", false)];
        assert_eq!(shown, expected.map(|(name, exists)| (at(name), exists)));
        fs::write(&file, "{").unwrap();
        assert_eq!(find_project(&project).unwrap_err().code, IpcErrorCode::Io);
        fs::remove_file(&file).unwrap();
        let error = find_project(&project).unwrap_err();
        assert_eq!(error.code, IpcErrorCode::NotFound);
    }

    #[cfg(unix)]
    #[test]
    fn recent_folder_replaced_by_a_link_is_missing() {
        use std::os::unix::fs::symlink;
        let tmp = TempDir::new("recent-link");
        let (a, secret) = (folder(&tmp, "a"), folder(&tmp, "secret"));
        fs::write(tmp.path().join("secret/w.semola-workspace"), "{}").unwrap();
        fs::remove_dir(&a).unwrap();
        symlink(&secret, &a).unwrap();
        let error = find_project(&untitled(&[&a])).unwrap_err();
        assert_eq!(error.code, IpcErrorCode::NotFound);
        // A folder above it, and a workspace file.
        let inside = format!("{a}/w.semola-workspace");
        assert!(find_project(&of_file(inside, &[])).is_err());
        let file = format!("{secret}/w.semola-workspace");
        assert!(find_project(&of_file(file, &[])).is_ok());
        // A folder listed in the workspace file.
        let base = fs::canonicalize(tmp.path()).unwrap();
        let list = base.join("list.semola-workspace");
        fs::write(&list, r#"{"folders": [{"path": "a"}]}"#).unwrap();
        let found = find_project(&of_file(list.display().to_string(), &[&a])).unwrap();
        let scope = Scope::new(&base.join("data"));
        found.grant(&scope);
        assert!(scope.roots().is_empty());
        let shown = &found.workspace.unwrap().folders[0];
        assert_eq!((&shown.path, shown.exists), (&a, false));
        // A link that was there when the user opened it is no replacement.
        let opened = of_file(list.display().to_string(), &[&secret]);
        assert!(find_project(&opened).unwrap().workspace.unwrap().folders[0].exists);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn recent_folder_comes_back_in_another_unicode_form_or_letter_case() {
        let tmp = TempDir::new("recent-forms");
        let base = fs::canonicalize(tmp.path()).unwrap();
        fs::create_dir(base.join("Cafe\u{301}")).unwrap();
        for name in ["Caf\u{e9}", "cafe\u{301}"] {
            let remembered = base.join(name).display().to_string();
            assert_eq!(
                find_project(&untitled(&[&remembered]))
                    .unwrap()
                    .folders
                    .len(),
                1
            );
        }
    }
}
