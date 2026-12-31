//! The last project (m1-layout-persistence, THINK decisions 9 to 12): `<data>/recent.json` holds
//! the workspace file, or the folders, that were open. Only Rust writes and reads it: opening the
//! project again gives access to its folders without a new choice, so the front end never sends a
//! path to remember and cannot write the file (`Scope::is_protected`).

use crate::{parse_workspace, Workspace};
use semola_core::fsutil::atomic_write;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::scope::{Scope, RECENT_FILE};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};

/// A larger file is not one of ours.
const MAX_RECENT_BYTES: u64 = 1024 * 1024;

/// What is open: a workspace file (its folders are written in it), else the folders of an untitled
/// workspace in the order they were added, else nothing.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Project {
    pub file: Option<String>,
    pub folders: Vec<String>,
}

impl Project {
    pub fn of_file(file: String) -> Self {
        Project {
            file: Some(file),
            folders: Vec::new(),
        }
    }

    pub fn is_open(&self) -> bool {
        self.file.is_some() || !self.folders.is_empty()
    }

    /// A folder joins the project. With a workspace file, that file is what keeps the list.
    pub fn add_folder(&mut self, folder: &str) {
        if self.file.is_none() && !self.folders.iter().any(|f| f == folder) {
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

/// The path as it was remembered, if it still leads to itself. It was canonical: when it leads
/// elsewhere now, a link took its place, to somewhere the user did not choose. Only the case of the
/// letters may differ, where the file system ignores it.
fn same_place(remembered: &str) -> io::Result<PathBuf> {
    let now = fs::canonicalize(remembered)?;
    let shown = now.display().to_string();
    let same = if cfg!(any(windows, target_os = "macos")) {
        shown.to_lowercase() == remembered.to_lowercase()
    } else {
        shown == remembered
    };
    if same {
        Ok(now)
    } else {
        Err(io::Error::new(
            io::ErrorKind::NotFound,
            "it leads to another place now",
        ))
    }
}

/// Looks for the project on the disk. It may take long, on a drive that does not answer. An error
/// when nothing is left of it, or its workspace file cannot be read.
pub fn find_project(project: &Project) -> Result<Reopened, IpcError> {
    if let Some(file) = &project.file {
        let written = Path::new(file);
        let path = same_place(file).map_err(|e| IpcError::from_io(&e, written))?;
        let text = fs::read_to_string(&path).map_err(|e| IpcError::from_io(&e, &path))?;
        let workspace = parse_workspace(&path, &text)?;
        return Ok(Reopened {
            project: Project::of_file(workspace.path.clone()),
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
    fn recent_project_follows_folders_but_a_workspace_file_keeps_its_own() {
        let mut project = Project::default();
        project.add_folder("/a");
        project.add_folder("/b");
        project.add_folder("/a");
        assert_eq!(project.folders, ["/a", "/b"]);
        project.remove_folder("/a");
        assert_eq!(project.folders, ["/b"]);
        project.remove_folder("/b");
        assert!(!project.is_open());
        let mut named = Project::of_file("/w.semola-workspace".into());
        named.add_folder("/a");
        assert!(named.folders.is_empty() && named.is_open());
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
        let file = tmp.path().join("w.semola-workspace");
        fs::write(&file, r#"{"folders": [{"path": "a"}, {"path": "gone"}]}"#).unwrap();
        let project = Project::of_file(file.display().to_string());
        let found = find_project(&project).unwrap();
        let data = TempDir::new("recent-file-data");
        let scope = Scope::new(data.path());
        found.grant(&scope);
        assert_eq!(scope.roots(), [PathBuf::from(a)]);
        assert!(scope.check(&file).is_ok());
        assert_eq!(found.workspace.unwrap().folders.len(), 2);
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
        assert!(find_project(&Project::of_file(inside)).is_err());
        let file = format!("{secret}/w.semola-workspace");
        assert!(find_project(&Project::of_file(file)).is_ok());
    }
}
