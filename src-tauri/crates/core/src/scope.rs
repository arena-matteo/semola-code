//! The session's path scope: which paths the commands may touch. Every module that reads or
//! writes a path the front end sent checks it here first.

use crate::ipc_error::{IpcError, IpcErrorCode};
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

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

    /// Removes a root folder; true when it was one. Files opened from it stay reachable.
    pub fn remove_root(&self, path: &Path) -> bool {
        let wanted = canonical(path).unwrap_or_else(|_| path.to_path_buf());
        let mut roots = self.roots.lock().unwrap_or_else(|e| e.into_inner());
        let before = roots.len();
        roots.retain(|root| root != &wanted && root.as_path() != path);
        roots.len() != before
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
        if picked || canonical.starts_with(&self.data_dir) || self.in_roots(&canonical) {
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
        assert!(scope.roots().is_empty());
        assert!(scope.check(&tmp.path().join("a/opened.txt")).is_ok());
        assert!(scope.check(&tmp.path().join("a/never.txt")).is_err());
        scope.add_root(&tmp.path().join("a")).unwrap();
        scope.add_root(&tmp.path().join("a")).unwrap(); // once
        assert_eq!(scope.roots().len(), 1);
        scope.clear_roots();
        assert!(scope.roots().is_empty());
    }
}
