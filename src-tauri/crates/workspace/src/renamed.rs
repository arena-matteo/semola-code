//! A project folder renamed on the disk is found again, beside its old name (asked by the owner in
//! the check of m1-layout-persistence). It is the same folder the user had chosen, so nothing new
//! becomes reachable: the disk's own mark tells it from any other, never its name or its content.

use crate::recent::same_place;
use serde::Serialize;
use std::collections::BTreeMap;
use std::fs;
use std::io::ErrorKind;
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

/// What stays the same when a folder gets another name: its number on the disk and when it was
/// made. The number alone is not enough, it is used again after a folder is deleted; the time alone
/// neither, a copy can keep it. None for a link, for what is not there, and where the disk does not
/// tell them (a FAT disk says nothing of its first folder).
pub fn folder_id(path: &Path) -> Option<String> {
    let meta = fs::symlink_metadata(path).ok()?;
    if !meta.is_dir() {
        return None;
    }
    let made = meta.created().ok()?.duration_since(UNIX_EPOCH).ok()?;
    let number = folder_number(path, &meta).filter(|_| !made.is_zero())?;
    Some(format!("{number:x}-{:x}", made.as_nanos()))
}

#[cfg(unix)]
fn folder_number(path: &Path, meta: &fs::Metadata) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    // The first folder of a disk has the same number on every disk of its kind: a stick plugged in
    // beside it would pass for it.
    let beside = fs::metadata(path.parent()?).ok()?;
    (beside.dev() == meta.dev()).then(|| meta.ino())
}

#[cfg(windows)]
fn folder_number(path: &Path, _meta: &fs::Metadata) -> Option<u64> {
    let open = winapi_util::Handle::from_path_any(path).ok()?;
    let number = winapi_util::file::information(&open).ok()?.file_index();
    (number != 0).then_some(number)
}

#[cfg(not(any(unix, windows)))]
fn folder_number(_path: &Path, _meta: &fs::Metadata) -> Option<u64> {
    None
}

/// The present path of the folder that was at `path`, if it only got another name: the one folder
/// beside it with that mark. None when it still has its name, was moved elsewhere or deleted, or
/// when two folders could be it.
pub fn find_renamed(path: &Path, id: &str) -> Option<PathBuf> {
    // On a disk that ignores the case, the old name still leads to a folder renamed `a` to `A`.
    match fs::canonicalize(path) {
        Ok(now) if now == path => return None,
        // A drive that does not answer is not a new name.
        Err(e) if e.kind() != ErrorKind::NotFound => return None,
        _ => {}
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
        // The new one may get its number at once; the clock of the disk moves in steps.
        std::thread::sleep(std::time::Duration::from_millis(60));
        fs::create_dir(&new).unwrap();
        assert_eq!(find_renamed(&old, &id), None);
        // A file is not a folder.
        fs::write(base.join("file"), "x").unwrap();
        assert_eq!(folder_id(&base.join("file")), None);
    }

    #[test]
    fn folders_made_together_are_told_apart() {
        let tmp = TempDir::new("renamed-together");
        let base = fs::canonicalize(tmp.path()).unwrap();
        let all: Vec<_> = (0..20).map(|n| base.join(n.to_string())).collect();
        for folder in &all {
            fs::create_dir(folder).unwrap();
        }
        let ids: std::collections::HashSet<_> = all.iter().map(|f| folder_id(f).unwrap()).collect();
        assert_eq!(ids.len(), all.len());
        let id = folder_id(&all[0]).unwrap();
        fs::remove_dir(&all[0]).unwrap();
        assert_eq!(find_renamed(&all[0], &id), None);
    }

    #[cfg(unix)]
    #[test]
    fn the_first_folder_of_a_disk_has_no_mark() {
        use std::os::unix::fs::MetadataExt;
        assert_eq!(folder_id(Path::new("/")), None);
        // Disks of their own: `/dev` everywhere, the second one on macOS, with a time as any folder.
        let dev = |path: &Path| fs::metadata(path).unwrap().dev();
        for path in ["/dev", "/System/Volumes/VM"].map(Path::new) {
            if path.exists() && dev(path) != dev(path.parent().unwrap()) {
                assert_eq!(folder_id(path), None, "{}", path.display());
            }
        }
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
