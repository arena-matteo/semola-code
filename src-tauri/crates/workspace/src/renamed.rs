//! A project folder renamed on the disk is found again, beside its old name (asked by the owner in
//! the check of m1-layout-persistence). It is the same folder the user had chosen, so nothing new
//! becomes reachable: the disk's own mark tells it from any other, never its name or its content.

use crate::recent::same_place;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

/// The marks of the project's folders, by path.
pub type FolderIds = BTreeMap<String, String>;

/// A project folder and its name of now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct RenamedFolder {
    pub from: String,
    pub to: String,
}

/// What stays the same when a folder gets another name: when it was made and, on Unix, its number
/// on the disk. The number alone is not enough, it is used again after a folder is deleted. None
/// for a link, for what is not there, and on a disk that does not tell the time.
pub fn folder_id(path: &Path) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_dir() {
        return None;
    }
    let made = meta.created().ok()?.duration_since(UNIX_EPOCH).ok()?;
    #[cfg(unix)]
    let number = std::os::unix::fs::MetadataExt::ino(&meta);
    // Windows tells it only to an open handle; the time counts there in tenths of a microsecond.
    #[cfg(not(unix))]
    let number = 0;
    Some(format!("{number:x}-{:x}", made.as_nanos()))
}

/// The present path of the folder that was at `path`, if it only got another name: the one folder
/// beside it with that mark. None when it still has its name, was moved elsewhere or deleted, or
/// when two folders could be it.
pub fn find_renamed(path: &Path, id: &str) -> Option<PathBuf> {
    // On a disk that ignores the case, the old name still leads to a folder renamed `a` to `A`.
    if fs::canonicalize(path).is_ok_and(|now| now == path) {
        return None;
    }
    let parent = same_place(path.parent()?.to_str()?).ok()?;
    let mut found = None;
    for entry in fs::read_dir(&parent).ok()?.flatten() {
        if !entry.file_type().is_ok_and(|kind| kind.is_dir()) {
            continue;
        }
        let place = entry.path();
        if folder_id(&place).as_deref() == Some(id) && found.replace(place).is_some() {
            return None;
        }
    }
    let found = fs::canonicalize(found?).ok()?;
    (found != path && found.parent() == Some(parent.as_path())).then_some(found)
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;

    #[test]
    fn a_renamed_folder_is_found_beside_its_old_name_and_nothing_else_is() {
        let tmp = TempDir::new("renamed");
        let base = fs::canonicalize(tmp.path()).unwrap();
        let (old, new) = (base.join("old"), base.join("new"));
        fs::create_dir(&old).unwrap();
        let id = folder_id(&old).unwrap();
        assert_eq!(find_renamed(&old, &id), None);
        fs::rename(&old, &new).unwrap();
        assert_eq!(folder_id(&old), None);
        assert_eq!(folder_id(&new).as_ref(), Some(&id));
        assert_eq!(find_renamed(&old, &id), Some(new.clone()));
        // Another folder has the old name now: that one is open.
        fs::create_dir(&old).unwrap();
        assert_ne!(folder_id(&old).as_ref(), Some(&id));
        assert_eq!(find_renamed(&old, &id), None);
        fs::remove_dir(&old).unwrap();
        // Moved elsewhere, or deleted with another one made in its place.
        fs::create_dir(base.join("other")).unwrap();
        fs::rename(&new, base.join("other/new")).unwrap();
        assert_eq!(find_renamed(&old, &id), None);
        fs::remove_dir(base.join("other/new")).unwrap();
        fs::create_dir(&new).unwrap();
        assert_eq!(find_renamed(&old, &id), None);
        // A file is not a folder.
        fs::write(base.join("file"), "x").unwrap();
        assert_eq!(folder_id(&base.join("file")), None);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_to_the_folder_is_not_the_folder() {
        let tmp = TempDir::new("renamed-link");
        let base = fs::canonicalize(tmp.path()).unwrap();
        let (old, new) = (base.join("in/old"), base.join("new"));
        fs::create_dir_all(&old).unwrap();
        let id = folder_id(&old).unwrap();
        fs::rename(&old, &new).unwrap();
        std::os::unix::fs::symlink(&new, base.join("in/link")).unwrap();
        assert_eq!(folder_id(&base.join("in/link")), None);
        assert_eq!(find_renamed(&old, &id), None);
    }

    #[cfg(any(windows, target_os = "macos"))]
    #[test]
    fn another_case_is_another_name() {
        let tmp = TempDir::new("renamed-case");
        let base = fs::canonicalize(tmp.path()).unwrap();
        let (old, new) = (base.join("name"), base.join("Name"));
        fs::create_dir(&old).unwrap();
        let id = folder_id(&old).unwrap();
        fs::rename(&old, &new).unwrap();
        assert_eq!(find_renamed(&old, &id), Some(new));
    }
}
