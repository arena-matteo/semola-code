//! Renaming a file in its own folder (m1-suggest-save-format, THINK decision 3): the Rename of
//! the save-format suggestion. The file must be in scope and a regular file (not a folder or a
//! link); the new name is one segment that passes [`check_name`] for this system; the target
//! is in the same folder. An existing target is refused unless the user chose to replace it.
//! A file the user picked outside the workspace folders stays reachable under its new name.

use crate::create::invalid;
use crate::names::{check_name, segments, NameOs};
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::scope::Scope;
use std::fs;
use std::path::Path;

/// Renames the file at `path` to `new_name` in the same folder; returns the new path.
pub fn rename_file(
    scope: &Scope,
    path: &Path,
    new_name: &str,
    replace: bool,
) -> Result<String, IpcError> {
    rename_file_on(scope, path, new_name, replace, NameOs::current())
}

/// [`rename_file`] with the name rules of `os` (tests).
pub fn rename_file_on(
    scope: &Scope,
    path: &Path,
    new_name: &str,
    replace: bool,
    os: NameOs,
) -> Result<String, IpcError> {
    // A link is refused before the scope check, which follows links to their target.
    let own = fs::symlink_metadata(path).map_err(|e| IpcError::from_io(&e, path))?;
    if !own.is_file() {
        return Err(IpcError::new(IpcErrorCode::InvalidName, "not a file").with_path(path));
    }
    let source = scope.check(path)?;
    check_name(new_name, os).map_err(|p| invalid(&p))?;
    if segments(new_name, os).len() != 1 {
        return Err(IpcError::new(IpcErrorCode::InvalidName, "a name, not a path").with_path(path));
    }
    let folder = source
        .parent()
        .ok_or_else(|| IpcError::new(IpcErrorCode::InvalidName, "no folder").with_path(path))?;
    let target = folder.join(new_name);
    if target == source {
        return Ok(target.display().to_string());
    }
    if scope.is_protected(&target) {
        return Err(IpcError::new(IpcErrorCode::OutOfScope, "a file of the app").with_path(&target));
    }
    if let Ok(there) = fs::symlink_metadata(&target) {
        // Only a regular file may be replaced, and only when asked.
        if !replace || !there.is_file() {
            return Err(IpcError::new(IpcErrorCode::Exists, "the name is taken").with_path(&target));
        }
    }
    fs::rename(&source, &target).map_err(|e| IpcError::from_io(&e, &target))?;
    if !scope.in_roots(&target) {
        scope.keep(&target);
    }
    Ok(target.display().to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use std::path::PathBuf;

    fn setup() -> (TempDir, Scope, PathBuf) {
        let tmp = TempDir::new("ws-rename");
        let data = tmp.path().join("data");
        fs::create_dir_all(&data).unwrap();
        fs::create_dir_all(tmp.path().join("root")).unwrap();
        let scope = Scope::new(&data);
        let root = scope.add_root(&tmp.path().join("root")).unwrap();
        (tmp, scope, root)
    }

    fn rename(scope: &Scope, path: &Path, name: &str, replace: bool) -> Result<String, IpcError> {
        rename_file_on(scope, path, name, replace, NameOs::Unix)
    }

    #[test]
    fn rename_never_makes_the_file_of_the_last_project() {
        let data = TempDir::new("rename-recent");
        let scope = Scope::new(data.path());
        let mine = data.path().join("mine.json");
        fs::write(&mine, "{}").unwrap();
        for name in ["recent.json", "Recent.JSON"] {
            let error = rename_file(&scope, &mine, name, true).unwrap_err();
            assert_eq!(error.code, IpcErrorCode::OutOfScope);
        }
        assert!(mine.exists());
        rename_file(&scope, &mine, "other.json", false).unwrap();
    }

    #[test]
    fn renames_in_the_same_folder_and_keeps_the_text() {
        let (_tmp, scope, root) = setup();
        fs::write(root.join("data"), "{\"a\": 1}").unwrap();
        let made = rename(&scope, &root.join("data"), "data.json", false).unwrap();
        assert_eq!(made, root.join("data.json").display().to_string());
        assert!(!root.join("data").exists());
        assert_eq!(
            fs::read_to_string(root.join("data.json")).unwrap(),
            "{\"a\": 1}"
        );
        // The same name is no change.
        let same = rename(&scope, &root.join("data.json"), "data.json", false).unwrap();
        assert_eq!(same, made);
    }

    #[test]
    fn refuses_paths_bad_names_folders_and_files_out_of_scope() {
        let (tmp, scope, root) = setup();
        fs::write(root.join("a.txt"), "a").unwrap();
        fs::create_dir(root.join("dir")).unwrap();
        for name in ["x/y.json", "../a.json", "", ".."] {
            let err = rename(&scope, &root.join("a.txt"), name, false).unwrap_err();
            assert_eq!(err.code, IpcErrorCode::InvalidName, "{name:?}");
        }
        let err = rename(&scope, &root.join("dir"), "dir.json", false).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::InvalidName);
        fs::write(tmp.path().join("outside.txt"), "o").unwrap();
        let err = rename(&scope, &tmp.path().join("outside.txt"), "o.json", false).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::OutOfScope);
        assert!(tmp.path().join("outside.txt").exists());
        let err = rename(&scope, &root.join("missing"), "m.json", false).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::NotFound);
        assert!(root.join("a.txt").exists());
    }

    #[test]
    fn an_existing_name_is_replaced_only_when_asked_and_never_a_folder() {
        let (_tmp, scope, root) = setup();
        fs::write(root.join("data"), "new").unwrap();
        fs::write(root.join("data.json"), "old").unwrap();
        fs::create_dir(root.join("taken.json")).unwrap();
        let err = rename(&scope, &root.join("data"), "data.json", false).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Exists);
        assert_eq!(fs::read_to_string(root.join("data.json")).unwrap(), "old");
        let err = rename(&scope, &root.join("data"), "taken.json", true).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Exists);
        assert!(root.join("taken.json").is_dir());
        rename(&scope, &root.join("data"), "data.json", true).unwrap();
        assert_eq!(fs::read_to_string(root.join("data.json")).unwrap(), "new");
        assert!(!root.join("data").exists());
    }

    #[test]
    fn a_picked_file_stays_reachable_under_its_new_name() {
        let (tmp, scope, _root) = setup();
        let picked = tmp.path().join("notes");
        fs::write(&picked, "# Title").unwrap();
        scope.allow(&picked).unwrap();
        let made = rename(&scope, &picked, "notes.md", false).unwrap();
        assert!(scope.check(Path::new(&made)).is_ok());
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_not_renamed() {
        let (_tmp, scope, root) = setup();
        fs::write(root.join("target.txt"), "t").unwrap();
        std::os::unix::fs::symlink(root.join("target.txt"), root.join("link")).unwrap();
        let err = rename(&scope, &root.join("link"), "link.json", false).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::InvalidName);
        assert!(root.join("link").exists() && root.join("target.txt").exists());
    }

    #[test]
    fn windows_rules_apply_on_windows() {
        let (_tmp, scope, root) = setup();
        fs::write(root.join("con"), "c").unwrap();
        let err = rename_file_on(
            &scope,
            &root.join("con"),
            "a:b.json",
            false,
            NameOs::Windows,
        )
        .unwrap_err();
        assert_eq!(err.code, IpcErrorCode::InvalidName);
        let err = rename_file_on(
            &scope,
            &root.join("con"),
            "x\\y.json",
            false,
            NameOs::Windows,
        )
        .unwrap_err();
        assert_eq!(err.code, IpcErrorCode::InvalidName);
    }
}
