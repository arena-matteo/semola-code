//! File-system helpers shared by the commands that write files.

use std::fs::{self, File};
use std::io::{self, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

/// Numbers the temporary files of this process, so that two writes of one target at the same
/// time never share one (m0-editor-core CR-001).
static NEXT_TMP: AtomicU64 = AtomicU64::new(0);

/// A file written beside its target and renamed over it on commit (m1-large-file-mode: the
/// chunked save writes it piece by piece). Readers see either the old or the new content, never
/// a partial file. If the target already exists, its permission bits are copied to the new
/// file. Dropping it without commit removes the temporary file and leaves the target as it was.
pub struct AtomicFile {
    path: PathBuf,
    tmp: PathBuf,
    file: Option<BufWriter<File>>,
    permissions: Option<fs::Permissions>,
}

impl AtomicFile {
    /// Creates the temporary file `.<name>.tmp-<pid>-<n>[-<tag>]` beside `path`; `<n>` is new at
    /// each call.
    pub fn create(path: &Path, tag: &str) -> io::Result<Self> {
        let name = path
            .file_name()
            .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidInput, "path has no file name"))?;
        let suffix = if tag.is_empty() {
            String::new()
        } else {
            format!("-{tag}")
        };
        let tmp = path.with_file_name(format!(
            ".{}.tmp-{}-{}{suffix}",
            name.to_string_lossy(),
            std::process::id(),
            NEXT_TMP.fetch_add(1, Ordering::Relaxed)
        ));
        let permissions = fs::metadata(path).ok().map(|m| m.permissions());
        let file = BufWriter::with_capacity(1 << 20, File::create(&tmp)?);
        Ok(AtomicFile {
            path: path.to_path_buf(),
            tmp,
            file: Some(file),
            permissions,
        })
    }

    pub fn write_all(&mut self, bytes: &[u8]) -> io::Result<()> {
        match self.file.as_mut() {
            Some(file) => file.write_all(bytes),
            None => Err(io::Error::other("already committed")),
        }
    }

    /// Flushes and syncs the temporary file, copies the permissions, renames it over the target.
    pub fn commit(mut self) -> io::Result<()> {
        let result = (|| {
            let file = self
                .file
                .take()
                .ok_or_else(|| io::Error::other("already committed"))?;
            let file = file.into_inner().map_err(|e| e.into_error())?;
            file.sync_all()?;
            drop(file);
            if let Some(permissions) = self.permissions.take() {
                fs::set_permissions(&self.tmp, permissions)?;
            }
            fs::rename(&self.tmp, &self.path)
        })();
        if result.is_err() {
            let _ = fs::remove_file(&self.tmp);
        }
        // Renamed or removed: nothing left for Drop.
        self.tmp = PathBuf::new();
        result
    }
}

impl Drop for AtomicFile {
    fn drop(&mut self) {
        if !self.tmp.as_os_str().is_empty() {
            self.file.take();
            let _ = fs::remove_file(&self.tmp);
        }
    }
}

/// Writes `bytes` to a temporary file beside `path`, syncs it, then renames it over `path`
/// (see [`AtomicFile`]). The temporary file is removed if any step fails, and the old file is
/// then left as it was.
pub fn atomic_write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let mut file = AtomicFile::create(path, "")?;
    file.write_all(bytes)?;
    file.commit()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data_dir::test_support::TempDir;

    #[test]
    fn fsutil_atomic_write_creates_and_replaces() {
        let tmp = TempDir::new("fsutil-write");
        let path = tmp.path().join("a.txt");
        atomic_write(&path, b"one").unwrap();
        atomic_write(&path, b"two").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"two");
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn fsutil_atomic_file_in_pieces_and_dropped_without_commit() {
        let tmp = TempDir::new("fsutil-pieces");
        let path = tmp.path().join("big.txt");
        fs::write(&path, b"old").unwrap();
        let mut file = AtomicFile::create(&path, "7").unwrap();
        file.write_all(b"one ").unwrap();
        file.write_all(b"two").unwrap();
        // Not committed yet: the old file is untouched.
        assert_eq!(fs::read(&path).unwrap(), b"old");
        file.commit().unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"one two");
        let mut file = AtomicFile::create(&path, "8").unwrap();
        file.write_all(b"lost").unwrap();
        drop(file);
        assert_eq!(fs::read(&path).unwrap(), b"one two");
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn fsutil_atomic_write_overlapping_writes_of_one_file() {
        const THREADS: usize = 8;
        const WRITES: usize = 50;
        let tmp = TempDir::new("fsutil-overlap");
        let path = tmp.path().join("a.txt");
        // Each thread writes its own letter, with its own length: a mix of two writes shows.
        let text = |thread: usize| vec![b'a' + thread as u8; 1000 + thread];
        let start = std::sync::Barrier::new(THREADS);
        let errors: Vec<io::Error> = std::thread::scope(|scope| {
            let threads: Vec<_> = (0..THREADS)
                .map(|thread| {
                    let (path, start) = (&path, &start);
                    scope.spawn(move || {
                        start.wait();
                        (0..WRITES)
                            .filter_map(|_| atomic_write(path, &text(thread)).err())
                            .collect::<Vec<_>>()
                    })
                })
                .collect();
            threads
                .into_iter()
                .flat_map(|thread| thread.join().unwrap())
                .collect()
        });
        assert!(
            errors.is_empty(),
            "{} failed: {:?}",
            errors.len(),
            errors[0]
        );
        let written = fs::read(&path).unwrap();
        assert!((0..THREADS).any(|thread| written == text(thread)));
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[cfg(unix)]
    #[test]
    fn fsutil_atomic_write_keeps_permission_bits() {
        use std::os::unix::fs::PermissionsExt;
        let tmp = TempDir::new("fsutil-mode");
        let path = tmp.path().join("script.sh");
        fs::write(&path, b"#!/bin/sh\n").unwrap();
        fs::set_permissions(&path, fs::Permissions::from_mode(0o750)).unwrap();
        atomic_write(&path, b"#!/bin/sh\necho hi\n").unwrap();
        assert_eq!(
            fs::metadata(&path).unwrap().permissions().mode() & 0o777,
            0o750
        );
    }
}
