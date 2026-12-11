//! Text files opened in the editor: `read_file` and `write_file` (docs/ROADMAP.md §IPC contract).
//!
//! Any offered encoding (see [`semola_core::encoding`]). A file opened and saved unchanged keeps its
//! bytes: the encoding, the BOM and the line-break style are reported on read and written back
//! on save. Every path is checked against the session [`Scope`].

use crate::large::{LargeOpen, LargeReader, Limits, Mode, Sessions, TooLarge, MIB};
pub use semola_core::encoding::Eol;
use semola_core::encoding::{self, detect_eol};
use semola_core::fsutil::atomic_write;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;
use std::time::UNIX_EPOCH;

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

/// Text of a file. `isBinary` files (NUL in the first 8 KB) come as lossy UTF-8, shown
/// read-only.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileText {
    /// With the file's own line breaks.
    pub text: String,
    /// WHATWG name (`UTF-8`, `UTF-16LE`, `windows-1252`…).
    pub encoding: &'static str,
    pub had_bom: bool,
    /// Bytes that could not be decoded were replaced with U+FFFD.
    pub had_errors: bool,
    /// The most frequent line break.
    pub eol: Eol,
    /// More than one kind of line break was found.
    pub mixed_eol: bool,
    pub is_binary: bool,
    pub size: u64,
}

/// The whole text, a large file to read in chunks, or a file above the maximum size
/// (m1-large-file-mode).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(untagged)]
pub enum ReadResult {
    Text(FileText),
    Large(LargeOpen),
    TooLarge(TooLarge),
}

/// Result of `write_file`: bytes written and modification time (ms since the Unix epoch).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    pub size: u64,
    pub mtime: u64,
}

/// The offered encoding for a name or label; `Encoding` error otherwise.
pub fn encoding_for(label: &str, path: &Path) -> Result<&'static encoding_rs::Encoding, IpcError> {
    encoding::lookup(label).ok_or_else(|| {
        IpcError::new(
            IpcErrorCode::Encoding,
            format!("encoding '{label}' is not supported"),
        )
        .with_path(path)
    })
}

/// Decodes file bytes, detecting the encoding unless one is given (Reopen with Encoding).
pub fn decode(bytes: &[u8], forced: Option<&'static encoding_rs::Encoding>) -> FileText {
    let d = match forced {
        Some(e) => encoding::decode_as(bytes, e),
        None => encoding::decode(bytes),
    };
    let eol = detect_eol(&d.text);
    FileText {
        text: d.text,
        encoding: d.encoding,
        had_bom: d.had_bom,
        had_errors: d.had_errors,
        eol: eol.eol,
        mixed_eol: eol.mixed,
        is_binary: d.is_binary,
        size: bytes.len() as u64,
    }
}

/// Encodes editor text for saving: every line break becomes `eol`, then the text is encoded;
/// a character the encoding cannot represent is an `Encoding` error.
pub fn encode(
    text: &str,
    encoding: &'static encoding_rs::Encoding,
    bom: bool,
    eol: Eol,
    path: &Path,
) -> Result<Vec<u8>, IpcError> {
    encoding::encode(&encoding::apply_eol(text, eol), encoding, bom).map_err(|u| {
        IpcError::new(
            IpcErrorCode::Encoding,
            format!("{u} in {}", encoding.name()),
        )
        .with_path(path)
    })
}

/// Reads a text file in scope: whole up to the large-file threshold, else opens a chunked read
/// in `sessions` (THINK decision 2); above the maximum nothing is read.
pub fn read_file(
    scope: &Scope,
    path: &Path,
    encoding: Option<&str>,
    limits: Limits,
    sessions: &Sessions,
) -> Result<ReadResult, IpcError> {
    let given = path;
    let path = scope.check(path)?;
    let forced = encoding.map(|e| encoding_for(e, &path)).transpose()?;
    let meta = fs::metadata(&path).map_err(|e| IpcError::from_io(&e, &path))?;
    if meta.is_dir() {
        return Err(IpcError::new(IpcErrorCode::Io, "is a directory").with_path(&path));
    }
    // Opened from a workspace folder: stays reachable if the folder is removed.
    if scope.in_roots(&path) {
        scope.keep(&path);
    }
    match limits.mode(meta.len()) {
        Mode::TooLarge => Ok(ReadResult::TooLarge(TooLarge {
            too_large: true,
            size: meta.len(),
            limit: limits.max_mb.saturating_mul(MIB),
        })),
        Mode::Large => {
            let source = given.display().to_string();
            let (reader, guess) = LargeReader::open(&path, meta.len(), forced, &source)
                .map_err(|e| IpcError::from_io(&e, &path))?;
            let id = sessions.next_id();
            sessions
                .reads
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .insert(id, reader);
            Ok(ReadResult::Large(LargeOpen {
                large: true,
                id,
                size: meta.len(),
                encoding: guess.encoding.name(),
                had_bom: guess.bom_len > 0,
                is_binary: guess.is_binary,
            }))
        }
        Mode::Whole => {
            let bytes = fs::read(&path).map_err(|e| IpcError::from_io(&e, &path))?;
            Ok(ReadResult::Text(decode(&bytes, forced)))
        }
    }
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
    let encoding = encoding_for(encoding, &path)?;
    if path.is_dir() {
        return Err(IpcError::new(IpcErrorCode::Io, "is a directory").with_path(&path));
    }
    // Encoded before anything is written: an unrepresentable character leaves the file as it was.
    let bytes = encode(text, encoding, bom, eol, &path)?;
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
    use semola_core::data_dir::test_support::TempDir;

    /// `read_file` with the default limits.
    fn read_file(
        scope: &Scope,
        path: &Path,
        encoding: Option<&str>,
    ) -> Result<ReadResult, IpcError> {
        super::read_file(
            scope,
            path,
            encoding,
            Limits::default(),
            &Sessions::default(),
        )
    }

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
    fn files_binary_files_come_as_lossy_text_and_unknown_encodings_are_refused() {
        let f = fixture("decode");
        let bin = f.data.path().join("img.bin");
        fs::write(&bin, b"PNG\x00\x01\xFF").unwrap();
        let t = text(read_file(&f.scope, &bin, None).unwrap());
        assert!(t.is_binary && t.had_errors);
        assert_eq!((t.text.as_str(), t.size), ("PNG\u{0}\u{1}\u{FFFD}", 6));
        let plain = f.data.path().join("a.txt");
        fs::write(&plain, "a").unwrap();
        assert_eq!(
            read_file(&f.scope, &plain, Some("klingon"))
                .unwrap_err()
                .code,
            IpcErrorCode::Encoding
        );
        assert_eq!(
            write_file(&f.scope, &plain, "b", "x-user-defined", false, Eol::Lf)
                .unwrap_err()
                .code,
            IpcErrorCode::Encoding
        );
        assert_eq!(fs::read(&plain).unwrap(), b"a");
    }

    /// Fixture files (roadmap evidence for m1-encoding-eol): each is detected, read, and saved
    /// back unchanged byte for byte from the LF text the editor works with.
    #[test]
    fn files_encoding_fixtures_round_trip_byte_for_byte() {
        let utf16 = |text: &str, little: bool, bom: bool| {
            let mut out = Vec::new();
            let units = bom
                .then_some(0xFEFFu16)
                .into_iter()
                .chain(text.encode_utf16());
            for u in units {
                out.extend_from_slice(&if little {
                    u.to_le_bytes()
                } else {
                    u.to_be_bytes()
                });
            }
            out
        };
        let shift_jis = encoding_rs::SHIFT_JIS
            .encode("日本語のテキストです。\r\nこんにちは、世界。\r\nファイルの文字コードを確認します。\r\n")
            .0
            .into_owned();
        // name, bytes, encoding, BOM, EOL, mixed
        type Case = (&'static str, Vec<u8>, &'static str, bool, Eol, bool);
        let cases: Vec<Case> = vec![
            ("utf8", "caffè\nnaïve\n".into(), "UTF-8", false, Eol::Lf, false),
            ("utf8-bom", "\u{FEFF}caffè\r\nok\r\n".into(), "UTF-8", true, Eol::Crlf, false),
            ("utf16le-bom", utf16("caffè ☕\r\nriga\r\n", true, true), "UTF-16LE", true, Eol::Crlf, false),
            ("utf16be-bom", utf16("caffè ☕\nriga\n", false, true), "UTF-16BE", true, Eol::Lf, false),
            ("utf16le", utf16("plain text\nmore\n", true, false), "UTF-16LE", false, Eol::Lf, false),
            ("utf16be", utf16("plain text\nmore\n", false, false), "UTF-16BE", false, Eol::Lf, false),
            (
                "windows-1252",
                b"Caff\xE8 e citt\xE0: \x80 5, \x93virgolette\x94 e \xABcos\xEC\xBB.\r\nPer\xF2 \xE8 cos\xEC.\r\n".to_vec(),
                "windows-1252",
                false,
                Eol::Crlf,
                false,
            ),
            ("shift_jis", shift_jis, "Shift_JIS", false, Eol::Crlf, false),
            ("cr", b"old\rmac\rfile\r".to_vec(), "UTF-8", false, Eol::Cr, false),
            ("mixed", b"a\r\nb\r\nc\n".to_vec(), "UTF-8", false, Eol::Crlf, true),
        ];
        let f = fixture("fixtures");
        for (name, bytes, encoding, bom, eol, mixed) in cases {
            let path = f.data.path().join(format!("{name}.txt"));
            fs::write(&path, &bytes).unwrap();
            let t = text(read_file(&f.scope, &path, None).unwrap());
            assert_eq!(
                (
                    t.encoding,
                    t.had_bom,
                    t.eol,
                    t.mixed_eol,
                    t.is_binary,
                    t.had_errors
                ),
                (encoding, bom, eol, mixed, false, false),
                "{name}"
            );
            // The editor's LF text, saved with what was read.
            let lf = t.text.replace("\r\n", "\n").replace('\r', "\n");
            write_file(&f.scope, &path, &lf, t.encoding, t.had_bom, t.eol).unwrap();
            if mixed {
                // A mixed file is written with its most frequent line break everywhere.
                assert_eq!(fs::read(&path).unwrap(), b"a\r\nb\r\nc\r\n", "{name}");
            } else {
                assert_eq!(fs::read(&path).unwrap(), bytes, "{name}");
            }
        }
    }

    #[test]
    fn files_forced_encoding_conversion_and_unrepresentable_characters() {
        let f = fixture("forced");
        let path = f.data.path().join("latin.txt");
        fs::write(&path, b"caff\xE8\n").unwrap();
        // Read as UTF-8 by force: the byte is replaced and reported.
        let t = text(read_file(&f.scope, &path, Some("utf-8")).unwrap());
        assert_eq!((t.text.as_str(), t.had_errors), ("caff\u{FFFD}\n", true));
        let t = text(read_file(&f.scope, &path, Some("latin1")).unwrap());
        assert_eq!((t.text.as_str(), t.encoding), ("caffè\n", "windows-1252"));
        // Save with Encoding: UTF-16LE with BOM, CRLF.
        write_file(&f.scope, &path, "caffè\n", "UTF-16LE", true, Eol::Crlf).unwrap();
        assert_eq!(
            fs::read(&path).unwrap(),
            b"\xFF\xFEc\x00a\x00f\x00f\x00\xE8\x00\r\x00\n\x00"
        );
        // A character windows-1252 lacks stops the save and leaves the file as it was.
        let before = fs::read(&path).unwrap();
        let err = write_file(
            &f.scope,
            &path,
            "ok\nπ = 3.14\n",
            "windows-1252",
            false,
            Eol::Lf,
        )
        .unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Encoding);
        assert_eq!(
            err.message,
            "'π' (U+03C0) at line 2, column 1 cannot be represented in windows-1252"
        );
        assert_eq!(fs::read(&path).unwrap(), before);
        // A forced encoding with a matching BOM skips it.
        fs::write(&path, b"\xEF\xBB\xBFx").unwrap();
        let t = text(read_file(&f.scope, &path, Some("UTF-8")).unwrap());
        assert_eq!((t.text.as_str(), t.had_bom), ("x", true));
    }

    #[test]
    fn files_large_and_too_large_follow_the_limits() {
        let f = fixture("large");
        let big = f.data.path().join("big.txt");
        fs::write(&big, "line\r\n".repeat(600_000)).unwrap(); // 3.6 MB
        let sessions = Sessions::default();
        let limits = Limits {
            large_mb: 2,
            max_mb: 3,
        };
        let read = |limits| super::read_file(&f.scope, &big, None, limits, &sessions).unwrap();
        assert_eq!(
            read(limits),
            ReadResult::TooLarge(TooLarge {
                too_large: true,
                size: 3_600_000,
                limit: 3 * MIB
            })
        );
        let ReadResult::Large(open) = read(Limits {
            max_mb: 4,
            ..limits
        }) else {
            panic!("not large")
        };
        assert_eq!(
            (open.size, open.encoding, open.had_bom, open.is_binary),
            (3_600_000, "UTF-8", false, false)
        );
        let mut reader = sessions.reads.lock().unwrap().remove(&open.id).unwrap();
        let first = reader.next_chunk(crate::large::CHUNK_BYTES).unwrap();
        assert!(first.done);
        assert_eq!(first.text.len(), 3_000_000);
        assert_eq!(first.eol, Some(Eol::Crlf));
        assert!(matches!(
            read(Limits {
                large_mb: 4,
                max_mb: 4
            }),
            ReadResult::Text(_)
        ));
    }

    #[test]
    fn files_a_generated_24_mb_file_reads_in_4_mb_chunks_with_default_limits() {
        let f = fixture("large-24");
        let big = f.data.path().join("big.txt");
        // 24 MB of varied lines with a non-ASCII character in each.
        let line = "Lorem ipsum dolor sit amet, è perché — 0123456789 abcdefghij\r\n";
        let count = 24 * MIB as usize / line.len() + 1;
        fs::write(&big, line.repeat(count)).unwrap();
        let sessions = Sessions::default();
        let open = match super::read_file(&f.scope, &big, None, Limits::default(), &sessions) {
            Ok(ReadResult::Large(open)) => open,
            other => panic!("{other:?}"),
        };
        let mut reader = sessions.reads.lock().unwrap().remove(&open.id).unwrap();
        let (mut chars, mut chunks) = (0usize, 0usize);
        loop {
            let chunk = reader.next_chunk(crate::large::CHUNK_BYTES).unwrap();
            chunks += 1;
            assert!(chunk.text.len() <= crate::large::CHUNK_BYTES);
            chars += chunk.text.len();
            if chunk.done {
                assert_eq!(chunk.eol, Some(Eol::Crlf));
                assert_eq!(chunk.bytes_read, open.size);
                break;
            }
        }
        assert_eq!(chunks, 7);
        assert_eq!(chars, (line.len() - 1) * count);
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
        let t = decode(b"a\r\nb\rc\r", None);
        assert_eq!(
            serde_json::to_value(ReadResult::Text(t)).unwrap(),
            serde_json::json!({"text": "a\r\nb\rc\r", "encoding": "UTF-8", "hadBom": false, "hadErrors": false, "eol": "cr", "mixedEol": true, "isBinary": false, "size": 7})
        );
        assert_eq!(
            serde_json::to_value(ReadResult::Large(LargeOpen {
                large: true,
                id: 3,
                size: 9,
                encoding: "UTF-16LE",
                had_bom: true,
                is_binary: false
            }))
            .unwrap(),
            serde_json::json!({"large": true, "id": 3, "size": 9, "encoding": "UTF-16LE", "hadBom": true, "isBinary": false})
        );
        assert_eq!(
            serde_json::to_value(ReadResult::TooLarge(TooLarge {
                too_large: true,
                size: 9,
                limit: 8
            }))
            .unwrap(),
            serde_json::json!({"tooLarge": true, "size": 9, "limit": 8})
        );
        assert_eq!(
            serde_json::from_value::<Eol>(serde_json::json!("crlf")).unwrap(),
            Eol::Crlf
        );
        assert_eq!(
            serde_json::from_value::<Eol>(serde_json::json!("cr")).unwrap(),
            Eol::Cr
        );
    }
}
