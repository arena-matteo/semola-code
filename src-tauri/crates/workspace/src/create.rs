//! New files and folders from the explorer (m1-explorer-create, THINK decision 2). An entry is
//! created only inside a workspace folder, with a name that passes [`check_name`] for this
//! system, and never over an existing path: the last segment is created with `create_new` or
//! `create_dir`, which fail when anything is already there.

use crate::names::{check_name, segments, NameOs, NameProblem};
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::scope::{canonical, Scope};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};

/// What to create.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum NewEntryKind {
    File,
    Folder,
}

/// The created entry and the name's warnings (Windows rules on other systems).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Created {
    pub path: String,
    /// The folders created on the way (`x` for `x/y`), outermost first.
    pub folders: Vec<String>,
    pub warnings: Vec<NameProblem>,
}

/// Something (a file, a folder, a link, even a broken one) is at `path`.
fn taken(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok()
}

/// A failed create as an IPC error: `Exists` whenever something is at the path, whatever the
/// system says (Windows answers `PermissionDenied` for a file over a folder), else the error's
/// own code (plan r3, THINK 7).
fn create_error(error: &std::io::Error, path: &Path) -> IpcError {
    if taken(path) {
        IpcError::new(IpcErrorCode::Exists, error.to_string()).with_path(path)
    } else {
        IpcError::from_io(error, path)
    }
}

fn out_of_scope(path: &Path) -> IpcError {
    IpcError::new(IpcErrorCode::OutOfScope, "not inside a workspace folder").with_path(path)
}

/// A name refused by [`check_name`]: `InvalidName`, the issue as the message (camelCase, as in
/// `NameIssue`), the segment in the path.
pub(crate) fn invalid(problem: &NameProblem) -> IpcError {
    let issue = serde_json::to_value(problem.issue)
        .ok()
        .and_then(|v| v.as_str().map(str::to_string))
        .unwrap_or_default();
    IpcError::new(IpcErrorCode::InvalidName, issue).with_path(Path::new(&problem.segment))
}

/// Creates `name` (one or more segments) in `parent`, a folder inside a workspace folder.
pub fn create_entry(
    scope: &Scope,
    parent: &Path,
    name: &str,
    kind: NewEntryKind,
) -> Result<Created, IpcError> {
    create_entry_on(scope, parent, name, kind, NameOs::current())
}

/// [`create_entry`] with the name rules of `os` (tests).
pub fn create_entry_on(
    scope: &Scope,
    parent: &Path,
    name: &str,
    kind: NewEntryKind,
    os: NameOs,
) -> Result<Created, IpcError> {
    let mut dir = scope.check(parent)?;
    if !scope.in_roots(&dir) {
        return Err(out_of_scope(parent));
    }
    // `Scope::check` accepts a missing path (a Save target): the parent must exist here.
    let meta = fs::metadata(&dir).map_err(|e| IpcError::from_io(&e, &dir))?;
    if !meta.is_dir() {
        return Err(IpcError::new(IpcErrorCode::InvalidName, "not a folder").with_path(&dir));
    }
    let warnings = check_name(name, os).map_err(|p| invalid(&p))?;
    let parts = segments(name, os);
    let (last, folders) = parts
        .split_last()
        .expect("check_name refuses an empty name");
    let mut made = Vec::new();
    for segment in folders {
        let next = dir.join(segment);
        match fs::create_dir(&next) {
            Ok(()) => made.push(next.display().to_string()),
            // Something is there already: a folder is used, anything else is refused below.
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists || taken(&next) => {}
            Err(e) => return Err(create_error(&e, &next)),
        }
        // A link may lead out of the workspace folder: follow it, then check again.
        dir = canonical(&next)?;
        if !scope.in_roots(&dir) {
            return Err(out_of_scope(&next));
        }
        if !dir.is_dir() {
            return Err(
                IpcError::new(IpcErrorCode::Exists, "a file has this name").with_path(&next)
            );
        }
    }
    let target: PathBuf = dir.join(last);
    let result = match kind {
        NewEntryKind::File => fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&target)
            .map(drop),
        NewEntryKind::Folder => fs::create_dir(&target),
    };
    result.map_err(|e| create_error(&e, &target))?;
    Ok(Created {
        path: target.display().to_string(),
        folders: made,
        warnings,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::names::NameIssue;
    use semola_core::data_dir::test_support::TempDir;

    fn setup() -> (TempDir, Scope, PathBuf) {
        let tmp = TempDir::new("ws-create");
        let data = tmp.path().join("data");
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(tmp.path().join("root")).unwrap();
        let scope = Scope::new(&data);
        let root = scope.add_root(&tmp.path().join("root")).unwrap();
        (tmp, scope, root)
    }

    fn create(
        scope: &Scope,
        parent: &Path,
        name: &str,
        kind: NewEntryKind,
    ) -> Result<Created, IpcError> {
        create_entry_on(scope, parent, name, kind, NameOs::Unix)
    }

    #[test]
    fn create_accepts_dotfiles_no_extension_and_several_dots() {
        let (_tmp, scope, root) = setup();
        for name in [".env.local", "Makefile", "a.b.c.yaml"] {
            let made = create(&scope, &root, name, NewEntryKind::File).unwrap();
            assert_eq!(made.path, root.join(name).display().to_string());
            assert!(made.warnings.is_empty() && made.folders.is_empty());
            assert_eq!(fs::read(root.join(name)).unwrap(), b"");
        }
        // The new file is in scope through its workspace folder.
        assert!(scope.check(&root.join("Makefile")).is_ok());
    }

    #[test]
    fn create_makes_the_missing_folders_of_a_nested_name() {
        let (_tmp, scope, root) = setup();
        let made = create(&scope, &root, "x/y", NewEntryKind::Folder).unwrap();
        assert!(root.join("x/y").is_dir());
        assert_eq!(made.folders, [root.join("x").display().to_string()]);
        // An existing folder on the way is reused; only the new ones are reported.
        let made = create(&scope, &root, "x/y/z/f.txt", NewEntryKind::File).unwrap();
        assert!(root.join("x/y/z/f.txt").is_file());
        assert_eq!(made.folders, [root.join("x/y/z").display().to_string()]);
    }

    #[test]
    fn create_never_overwrites_a_file_or_a_folder() {
        let (_tmp, scope, root) = setup();
        fs::write(root.join("keep.txt"), "kept").unwrap();
        fs::create_dir(root.join("dir")).unwrap();
        fs::write(root.join("dir/inner.txt"), "inner").unwrap();
        for (name, kind) in [
            ("keep.txt", NewEntryKind::File),
            ("keep.txt", NewEntryKind::Folder),
            ("dir", NewEntryKind::File),
            ("dir", NewEntryKind::Folder),
        ] {
            let err = create(&scope, &root, name, kind).unwrap_err();
            assert_eq!(err.code, IpcErrorCode::Exists, "{name} {kind:?}");
        }
        // A file where a folder of the path should be.
        let err = create(&scope, &root, "keep.txt/new", NewEntryKind::File).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Exists);
        assert_eq!(fs::read_to_string(root.join("keep.txt")).unwrap(), "kept");
        assert_eq!(
            fs::read_to_string(root.join("dir/inner.txt")).unwrap(),
            "inner"
        );
    }

    #[test]
    fn create_reports_exists_for_whatever_is_at_the_path_on_every_system() {
        let (_tmp, scope, root) = setup();
        fs::create_dir(root.join("folder")).unwrap();
        fs::write(root.join("file"), "f").unwrap();
        // Windows answers PermissionDenied for a file over a folder: still Exists.
        let err = create(&scope, &root, "folder", NewEntryKind::File).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Exists);
        assert_eq!(
            err.path.as_deref(),
            Some(root.join("folder").display().to_string().as_str())
        );
        let err = create(&scope, &root, "file", NewEntryKind::Folder).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Exists);
        let err = create(&scope, &root, "file/inner", NewEntryKind::Folder).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Exists);
        assert!(root.join("folder").is_dir());
        assert_eq!(fs::read_to_string(root.join("file")).unwrap(), "f");
    }

    #[cfg(unix)]
    #[test]
    fn create_keeps_permission_denied_when_nothing_is_there() {
        use std::os::unix::fs::PermissionsExt;
        let (_tmp, scope, root) = setup();
        let locked = root.join("locked");
        fs::create_dir(&locked).unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();
        // Root ignores the mode: nothing to check then.
        let probe = locked.join("probe");
        if fs::write(&probe, "").is_ok() {
            fs::remove_file(&probe).unwrap();
        } else {
            for (name, kind) in [("f.txt", NewEntryKind::File), ("d/e", NewEntryKind::Folder)] {
                let err = create(&scope, &locked, name, kind).unwrap_err();
                assert_eq!(err.code, IpcErrorCode::PermissionDenied, "{name}");
            }
        }
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
    }

    #[test]
    fn create_refuses_bad_names_and_warns_on_windows_names() {
        let (_tmp, scope, root) = setup();
        let err = create(&scope, &root, "a/../b", NewEntryKind::File).unwrap_err();
        assert_eq!(
            (err.code, err.message.as_str()),
            (IpcErrorCode::InvalidName, "dotSegment")
        );
        let err = create(&scope, &root, "", NewEntryKind::Folder).unwrap_err();
        assert_eq!(
            (err.code, err.message.as_str()),
            (IpcErrorCode::InvalidName, "empty")
        );
        assert!(!root.join("b").exists() && !root.join("a").exists());
        let made = create(&scope, &root, "aux.txt", NewEntryKind::File).unwrap();
        assert_eq!(made.warnings[0].issue, NameIssue::Reserved);
        // The same name with the Windows rules is refused and nothing is created.
        let err = create_entry_on(&scope, &root, "con/x", NewEntryKind::File, NameOs::Windows)
            .unwrap_err();
        assert_eq!(
            (err.code, err.message.as_str()),
            (IpcErrorCode::InvalidName, "reserved")
        );
        assert!(!root.join("con").exists());
    }

    #[test]
    fn create_stays_inside_the_workspace_folders() {
        let (tmp, scope, root) = setup();
        let outside = tmp.path().join("outside");
        fs::create_dir(&outside).unwrap();
        // A folder that is not a workspace folder, even the data directory.
        for parent in [outside.clone(), tmp.path().join("data")] {
            let err = create(&scope, &parent, "f.txt", NewEntryKind::File).unwrap_err();
            assert_eq!(err.code, IpcErrorCode::OutOfScope);
        }
        let err = create(&scope, &root.join("missing"), "f.txt", NewEntryKind::File).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::NotFound);
        fs::write(root.join("file.txt"), "").unwrap();
        let err = create(&scope, &root.join("file.txt"), "f.txt", NewEntryKind::File).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::InvalidName);
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
    }

    #[cfg(unix)]
    #[test]
    fn create_does_not_follow_a_link_out_of_the_workspace_folder() {
        use std::os::unix::fs::symlink;
        let (tmp, scope, root) = setup();
        let outside = tmp.path().join("outside");
        fs::create_dir(&outside).unwrap();
        symlink(&outside, root.join("escape")).unwrap();
        let err = create(&scope, &root, "escape/f.txt", NewEntryKind::File).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::OutOfScope);
        let err = create(&scope, &root.join("escape"), "f.txt", NewEntryKind::File).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::OutOfScope);
        assert_eq!(fs::read_dir(&outside).unwrap().count(), 0);
        // A link inside the folder is followed; a dangling one is never written through.
        fs::create_dir(root.join("sub")).unwrap();
        symlink(root.join("sub"), root.join("to-sub")).unwrap();
        create(&scope, &root, "to-sub/g.txt", NewEntryKind::File).unwrap();
        assert!(root.join("sub/g.txt").is_file());
        symlink(outside.join("nothing"), root.join("dangling")).unwrap();
        let err = create(&scope, &root, "dangling", NewEntryKind::File).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Exists);
        assert!(!outside.join("nothing").exists());
    }
}
