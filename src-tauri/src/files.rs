//! Text files opened in the editor: `read_file` and `write_file` (docs/ROADMAP.md §IPC contract).
//!
//! Only UTF-8 at this stage (other encodings arrive with m1-encoding-eol). A file opened and
//! saved unchanged keeps its bytes: the BOM and the line-break style are reported on read and
//! written back on save. Every path is checked against the session [`Scope`].

use crate::fsutil::atomic_write;
use crate::ipc_error::{IpcError, IpcErrorCode};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

/// Files above this size are reported as `{largeFile: true}` and not read.
pub const LARGE_FILE_BYTES: u64 = 10 * 1024 * 1024;
/// A NUL byte in this many leading bytes marks the file as binary.
pub const BINARY_SNIFF_BYTES: usize = 8 * 1024;
const BOM: &[u8] = b"\xEF\xBB\xBF";
const UTF8: &str = "utf-8";

/// Paths the commands may touch: the data dir and the files the user picked in an OS dialog
/// during this session. Paths are compared in canonical form.
#[derive(Debug)]
pub struct Scope {
    data_dir: PathBuf,
    picked: Mutex<HashSet<PathBuf>>,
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
        let picked = self.picked.lock().unwrap_or_else(|e| e.into_inner());
        if picked.contains(&canonical) || canonical.starts_with(&self.data_dir) {
            Ok(canonical)
        } else {
            Err(IpcError::new(
                IpcErrorCode::OutOfScope,
                "not a file picked in a dialog or inside the data directory",
            )
            .with_path(path))
        }
    }
}

/// Line-break style of a document.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Eol {
    Lf,
    Crlf,
}

/// Text of a file, or `isBinary` with empty text.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileText {
    pub text: String,
    pub encoding: &'static str,
    pub had_bom: bool,
    pub eol: Eol,
    pub is_binary: bool,
    pub size: u64,
}

/// `{largeFile: true, size}`: the file was not read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LargeFile {
    pub large_file: bool,
    pub size: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum ReadResult {
    Text(FileText),
    Large(LargeFile),
}

/// Result of `write_file`: bytes written and modification time (ms since the Unix epoch).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    pub size: u64,
    pub mtime: u64,
}

fn check_encoding(encoding: Option<&str>, path: &Path) -> Result<(), IpcError> {
    match encoding {
        None => Ok(()),
        Some(e) if e.eq_ignore_ascii_case(UTF8) || e.eq_ignore_ascii_case("utf8") => Ok(()),
        Some(e) => Err(IpcError::new(
            IpcErrorCode::Encoding,
            format!("encoding '{e}' is not supported yet; only UTF-8"),
        )
        .with_path(path)),
    }
}

/// `"crlf"` if the first line break is CRLF, else `"lf"` (also with no line break).
pub fn detect_eol(text: &str) -> Eol {
    match text.find('\n') {
        Some(i) if i > 0 && text.as_bytes()[i - 1] == b'\r' => Eol::Crlf,
        _ => Eol::Lf,
    }
}

/// Decodes file bytes: binary sniffing, BOM, UTF-8 check and EOL detection.
pub fn decode(bytes: &[u8], path: &Path) -> Result<FileText, IpcError> {
    let size = bytes.len() as u64;
    if bytes[..bytes.len().min(BINARY_SNIFF_BYTES)].contains(&0) {
        return Ok(FileText {
            text: String::new(),
            encoding: UTF8,
            had_bom: false,
            eol: Eol::Lf,
            is_binary: true,
            size,
        });
    }
    let had_bom = bytes.starts_with(BOM);
    let body = if had_bom { &bytes[BOM.len()..] } else { bytes };
    let text = std::str::from_utf8(body).map_err(|e| {
        IpcError::new(
            IpcErrorCode::Encoding,
            format!(
                "not valid UTF-8 at byte {}",
                e.valid_up_to() + if had_bom { BOM.len() } else { 0 }
            ),
        )
        .with_path(path)
    })?;
    Ok(FileText {
        eol: detect_eol(text),
        text: text.to_string(),
        encoding: UTF8,
        had_bom,
        is_binary: false,
        size,
    })
}

/// Encodes editor text for saving: any line break becomes `eol`, and the BOM is prepended if
/// asked.
pub fn encode(text: &str, bom: bool, eol: Eol) -> Vec<u8> {
    let lf = text.replace("\r\n", "\n");
    let body = match eol {
        Eol::Lf => lf,
        Eol::Crlf => lf.replace('\n', "\r\n"),
    };
    let mut bytes = Vec::with_capacity(body.len() + BOM.len());
    if bom {
        bytes.extend_from_slice(BOM);
    }
    bytes.extend_from_slice(body.as_bytes());
    bytes
}

/// Reads a text file in scope.
pub fn read_file(
    scope: &Scope,
    path: &Path,
    encoding: Option<&str>,
) -> Result<ReadResult, IpcError> {
    let path = scope.check(path)?;
    check_encoding(encoding, &path)?;
    let meta = fs::metadata(&path).map_err(|e| IpcError::from_io(&e, &path))?;
    if meta.is_dir() {
        return Err(IpcError::new(IpcErrorCode::Io, "is a directory").with_path(&path));
    }
    if meta.len() > LARGE_FILE_BYTES {
        return Ok(ReadResult::Large(LargeFile {
            large_file: true,
            size: meta.len(),
        }));
    }
    let bytes = fs::read(&path).map_err(|e| IpcError::from_io(&e, &path))?;
    decode(&bytes, &path).map(ReadResult::Text)
}

/// Writes editor text to a file in scope, atomically.
pub fn write_file(
    scope: &Scope,
    path: &Path,
    text: &str,
    encoding: &str,
    bom: bool,
    eol: Eol,
) -> Result<WriteResult, IpcError> {
    let path = scope.check(path)?;
    check_encoding(Some(encoding), &path)?;
    if path.is_dir() {
        return Err(IpcError::new(IpcErrorCode::Io, "is a directory").with_path(&path));
    }
    let bytes = encode(text, bom, eol);
    atomic_write(&path, &bytes).map_err(|e| IpcError::from_io(&e, &path))?;
    let meta = fs::metadata(&path).map_err(|e| IpcError::from_io(&e, &path))?;
    let mtime = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_millis() as u64);
    Ok(WriteResult {
        size: meta.len(),
        mtime,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data_dir::test_support::TempDir;

    /// A data dir and an unrelated folder with the user's files.
    struct Fixture {
        data: TempDir,
        user: TempDir,
        scope: Scope,
    }

    fn fixture(tag: &str) -> Fixture {
        let data = TempDir::new(&format!("files-{tag}-data"));
        let user = TempDir::new(&format!("files-{tag}-user"));
        let scope = Scope::new(data.path());
        Fixture { data, user, scope }
    }

    fn text(result: ReadResult) -> FileText {
        match result {
            ReadResult::Text(t) => t,
            other => panic!("expected text, got {other:?}"),
        }
    }

    /// Root ignores permission bits, so the permission test is skipped there.
    #[cfg(unix)]
    fn is_root() -> bool {
        std::process::Command::new("id")
            .arg("-u")
            .output()
            .map(|o| o.stdout.trim_ascii() == b"0")
            .unwrap_or(false)
    }

    #[test]
    fn files_scope_allows_picked_paths_and_the_data_dir_only() {
        let f = fixture("scope");
        let user_file = f.user.path().join("notes.txt");
        fs::write(&user_file, "hi").unwrap();
        let err = read_file(&f.scope, &user_file, None).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::OutOfScope);
        f.scope.allow(&user_file).unwrap();
        assert_eq!(
            text(read_file(&f.scope, &user_file, None).unwrap()).text,
            "hi"
        );
        // Another file in the same folder is still out of scope.
        let sibling = f.user.path().join("other.txt");
        fs::write(&sibling, "x").unwrap();
        assert_eq!(
            read_file(&f.scope, &sibling, None).unwrap_err().code,
            IpcErrorCode::OutOfScope
        );
        // Inside the data dir is in scope, also through a `..` detour that ends inside.
        let inside = f.data.path().join("note.txt");
        fs::write(&inside, "d").unwrap();
        let detour = f.data.path().join("sub").join("..").join("note.txt");
        fs::create_dir(f.data.path().join("sub")).unwrap();
        assert_eq!(text(read_file(&f.scope, &detour, None).unwrap()).text, "d");
        // `..` leading out of the data dir, and relative paths, are refused.
        let escape = f
            .data
            .path()
            .join("..")
            .join(f.user.path().file_name().unwrap())
            .join("other.txt");
        assert_eq!(
            read_file(&f.scope, &escape, None).unwrap_err().code,
            IpcErrorCode::OutOfScope
        );
        assert_eq!(
            read_file(&f.scope, Path::new("notes.txt"), None)
                .unwrap_err()
                .code,
            IpcErrorCode::OutOfScope
        );
        assert_eq!(
            write_file(&f.scope, &sibling, "y", "utf-8", false, Eol::Lf)
                .unwrap_err()
                .code,
            IpcErrorCode::OutOfScope
        );
        assert_eq!(fs::read(&sibling).unwrap(), b"x");
    }

    #[cfg(unix)]
    #[test]
    fn files_scope_follows_symlinks_to_their_target() {
        let f = fixture("symlink");
        let outside = f.user.path().join("secret.txt");
        fs::write(&outside, "s").unwrap();
        let link = f.data.path().join("link.txt");
        std::os::unix::fs::symlink(&outside, &link).unwrap();
        assert_eq!(
            read_file(&f.scope, &link, None).unwrap_err().code,
            IpcErrorCode::OutOfScope
        );
    }

    #[test]
    fn files_save_as_target_that_does_not_exist_yet() {
        let f = fixture("saveas");
        let target = f.user.path().join("new.txt");
        let allowed = f.scope.allow(&target).unwrap();
        assert_eq!(
            allowed,
            fs::canonicalize(f.user.path()).unwrap().join("new.txt")
        );
        let w = write_file(&f.scope, &target, "a\nb\n", "utf-8", false, Eol::Lf).unwrap();
        assert_eq!(w.size, 4);
        assert!(w.mtime > 0);
        assert_eq!(fs::read(&target).unwrap(), b"a\nb\n");
        let missing_parent = f.user.path().join("nope").join("x.txt");
        assert_eq!(
            f.scope.allow(&missing_parent).unwrap_err().code,
            IpcErrorCode::NotFound
        );
    }

    #[test]
    fn files_bom_and_crlf_round_trip_byte_for_byte() {
        let f = fixture("roundtrip");
        let path = f.user.path().join("crlf.txt");
        let original = "\u{FEFF}caffè\r\nnaïve – ok\r\n".as_bytes().to_vec();
        fs::write(&path, &original).unwrap();
        f.scope.allow(&path).unwrap();
        let t = text(read_file(&f.scope, &path, Some("UTF-8")).unwrap());
        assert!(t.had_bom);
        assert_eq!(t.eol, Eol::Crlf);
        assert_eq!(t.size, original.len() as u64);
        assert_eq!(t.text, "caffè\r\nnaïve – ok\r\n");
        // The editor hands back LF text; saving restores CRLF and the BOM.
        let edited = t.text.replace("\r\n", "\n");
        write_file(&f.scope, &path, &edited, "utf-8", t.had_bom, t.eol).unwrap();
        assert_eq!(fs::read(&path).unwrap(), original);
        // Typed text gets the same style.
        write_file(
            &f.scope,
            &path,
            &format!("{edited}nuovo\n"),
            "utf-8",
            true,
            Eol::Crlf,
        )
        .unwrap();
        assert!(fs::read(&path)
            .unwrap()
            .ends_with("ok\r\nnuovo\r\n".as_bytes()));
    }

    #[test]
    fn files_eol_detection() {
        assert_eq!(detect_eol(""), Eol::Lf);
        assert_eq!(detect_eol("one line"), Eol::Lf);
        assert_eq!(detect_eol("a\nb\r\n"), Eol::Lf);
        assert_eq!(detect_eol("a\r\nb\n"), Eol::Crlf);
        assert_eq!(detect_eol("\nb"), Eol::Lf);
        assert_eq!(encode("a\r\nb\nc", false, Eol::Lf), b"a\nb\nc");
        assert_eq!(encode("a\nb", true, Eol::Crlf), b"\xEF\xBB\xBFa\r\nb");
    }

    #[test]
    fn files_binary_invalid_utf8_and_other_encodings() {
        let f = fixture("decode");
        let bin = f.data.path().join("img.bin");
        fs::write(&bin, b"PNG\x00\x01\x02").unwrap();
        let t = text(read_file(&f.scope, &bin, None).unwrap());
        assert!(t.is_binary);
        assert_eq!((t.text.as_str(), t.size), ("", 6));
        let latin1 = f.data.path().join("latin1.txt");
        fs::write(&latin1, b"caff\xE8\n").unwrap();
        let err = read_file(&f.scope, &latin1, None).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Encoding);
        assert!(err.message.contains("byte 4"), "{}", err.message);
        let plain = f.data.path().join("a.txt");
        fs::write(&plain, "a").unwrap();
        assert_eq!(
            read_file(&f.scope, &plain, Some("windows-1252"))
                .unwrap_err()
                .code,
            IpcErrorCode::Encoding
        );
        assert_eq!(
            write_file(&f.scope, &plain, "b", "utf-16le", false, Eol::Lf)
                .unwrap_err()
                .code,
            IpcErrorCode::Encoding
        );
        assert_eq!(fs::read(&plain).unwrap(), b"a");
    }

    #[test]
    fn files_large_files_are_reported_without_reading() {
        let f = fixture("large");
        let big = f.data.path().join("big.log.txt");
        let file = fs::File::create(&big).unwrap();
        file.set_len(LARGE_FILE_BYTES + 1).unwrap();
        assert_eq!(
            read_file(&f.scope, &big, None).unwrap(),
            ReadResult::Large(LargeFile {
                large_file: true,
                size: LARGE_FILE_BYTES + 1
            })
        );
        file.set_len(LARGE_FILE_BYTES).unwrap();
        assert!(
            matches!(read_file(&f.scope, &big, None).unwrap(), ReadResult::Text(t) if t.is_binary)
        );
    }

    #[test]
    fn files_missing_files_and_directories() {
        let f = fixture("missing");
        let gone = f.data.path().join("gone.txt");
        assert_eq!(
            read_file(&f.scope, &gone, None).unwrap_err().code,
            IpcErrorCode::NotFound
        );
        let dir = f.data.path().join("folder");
        fs::create_dir(&dir).unwrap();
        assert_eq!(
            read_file(&f.scope, &dir, None).unwrap_err().code,
            IpcErrorCode::Io
        );
        assert_eq!(
            write_file(&f.scope, &dir, "x", "utf-8", false, Eol::Lf)
                .unwrap_err()
                .code,
            IpcErrorCode::Io
        );
    }

    #[cfg(unix)]
    #[test]
    fn files_permission_errors_map_and_keep_the_old_file() {
        use std::os::unix::fs::PermissionsExt;
        if is_root() {
            return; // root ignores permission bits
        }
        let f = fixture("perm");
        let locked = f.data.path().join("locked.txt");
        fs::write(&locked, "secret").unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000)).unwrap();
        assert_eq!(
            read_file(&f.scope, &locked, None).unwrap_err().code,
            IpcErrorCode::PermissionDenied
        );
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o644)).unwrap();
        // A read-only folder: the temp file cannot be created, the old file stays as it was.
        let ro = f.data.path().join("ro");
        fs::create_dir(&ro).unwrap();
        let kept = ro.join("kept.txt");
        fs::write(&kept, "old").unwrap();
        fs::set_permissions(&ro, fs::Permissions::from_mode(0o555)).unwrap();
        let err = write_file(&f.scope, &kept, "new", "utf-8", false, Eol::Lf).unwrap_err();
        fs::set_permissions(&ro, fs::Permissions::from_mode(0o755)).unwrap();
        assert_eq!(err.code, IpcErrorCode::PermissionDenied);
        assert_eq!(fs::read(&kept).unwrap(), b"old");
        assert_eq!(fs::read_dir(&ro).unwrap().count(), 1);
    }

    #[test]
    fn files_results_serialize_per_the_ipc_contract() {
        let t = decode(b"a\r\nb", Path::new("/x")).unwrap();
        assert_eq!(
            serde_json::to_value(ReadResult::Text(t)).unwrap(),
            serde_json::json!({"text": "a\r\nb", "encoding": "utf-8", "hadBom": false, "eol": "crlf", "isBinary": false, "size": 4})
        );
        assert_eq!(
            serde_json::to_value(ReadResult::Large(LargeFile {
                large_file: true,
                size: 9
            }))
            .unwrap(),
            serde_json::json!({"largeFile": true, "size": 9})
        );
        assert_eq!(
            serde_json::from_value::<Eol>(serde_json::json!("crlf")).unwrap(),
            Eol::Crlf
        );
    }
}
