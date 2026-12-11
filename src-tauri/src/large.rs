//! Large files (m1-large-file-mode, THINK decisions 2, 3 and 7).
//!
//! Above the large-file threshold a file is read in chunks of about 4 MB: the encoding is
//! guessed from its first 1 MB, each chunk is decoded with `encoding_rs`'s streaming decoder
//! (a character cut between chunks is carried over) and its line breaks become LF (a CR at the
//! end of a chunk is carried over), counting each kind. Saving such a document goes the other
//! way, chunk by chunk, into a temporary file renamed over the target at the end. Above the
//! maximum size the file is not read at all. Files named on the command line are opened at
//! start.

use encoding_rs::{CoderResult, Decoder, Encoder, EncoderResult, Encoding, UTF_16BE, UTF_16LE};
use semola_core::encoding::{self, Eol, EolInfo, Unmappable};
use semola_core::fsutil::AtomicFile;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Instant;

pub const MIB: u64 = 1024 * 1024;
/// Defaults of `files.largeFileThresholdMB` and `files.maxFileSizeMB` (owner decisions).
pub const DEFAULT_LARGE_MB: u64 = 20;
pub const DEFAULT_MAX_MB: u64 = 256;
/// Bytes read per chunk.
pub const CHUNK_BYTES: usize = 4 * MIB as usize;
/// Bytes the encoding of a large file is guessed from.
pub const SAMPLE_BYTES: usize = MIB as usize;

/// The two size settings, in MB (from the front end; THINK decision 1).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Limits {
    pub large_mb: u64,
    pub max_mb: u64,
}

impl Default for Limits {
    fn default() -> Self {
        Limits {
            large_mb: DEFAULT_LARGE_MB,
            max_mb: DEFAULT_MAX_MB,
        }
    }
}

/// What to do with a file of `size` bytes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    Whole,
    Large,
    TooLarge,
}

impl Limits {
    pub fn mode(&self, size: u64) -> Mode {
        if size > self.max_mb.saturating_mul(MIB) {
            Mode::TooLarge
        } else if size > self.large_mb.saturating_mul(MIB) {
            Mode::Large
        } else {
            Mode::Whole
        }
    }
}

/// `read_file` result for a large file: read it with `read_file_chunk(id)`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LargeOpen {
    pub large: bool,
    pub id: u64,
    pub size: u64,
    pub encoding: &'static str,
    pub had_bom: bool,
    pub is_binary: bool,
}

/// `read_file` result above the maximum size: nothing was read.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TooLarge {
    pub too_large: bool,
    pub size: u64,
    /// The maximum, in bytes.
    pub limit: u64,
}

/// One chunk of a large file, with LF line breaks. The last one (`done`) carries the file's
/// line breaks and whether bytes were replaced.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Chunk {
    pub text: String,
    pub done: bool,
    /// Bytes of the file read so far (BOM included).
    pub bytes_read: u64,
    pub size: u64,
    pub eol: Option<Eol>,
    pub mixed_eol: Option<bool>,
    pub had_errors: bool,
}

/// Line breaks turned into LF across chunks, counting each kind.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct LineBreaks {
    pub lf: usize,
    pub crlf: usize,
    pub cr: usize,
    /// The previous chunk ended with CR: a LF at the start of this one belongs to it.
    pending_cr: bool,
}

impl LineBreaks {
    /// `text` with CRLF and CR turned into LF; `last` settles a CR at the very end.
    pub fn normalize(&mut self, text: &str, last: bool) -> String {
        let mut out = String::with_capacity(text.len());
        let mut rest = text;
        if self.pending_cr {
            self.pending_cr = false;
            if let Some(after) = rest.strip_prefix('\n') {
                self.crlf += 1;
                rest = after;
            } else {
                self.cr += 1;
            }
        }
        let bytes = rest.as_bytes();
        let mut start = 0;
        let mut i = 0;
        while i < bytes.len() {
            match bytes[i] {
                b'\n' => self.lf += 1,
                b'\r' => {
                    out.push_str(&rest[start..i]);
                    out.push('\n');
                    if bytes.get(i + 1) == Some(&b'\n') {
                        self.crlf += 1;
                        i += 1;
                    } else if i + 1 == bytes.len() {
                        // Decided by the next chunk (or by the end of the file).
                        self.pending_cr = true;
                    } else {
                        self.cr += 1;
                    }
                    start = i + 1;
                }
                _ => {}
            }
            i += 1;
        }
        out.push_str(&rest[start..]);
        if last && self.pending_cr {
            self.pending_cr = false;
            self.cr += 1;
        }
        out
    }

    pub fn info(&self) -> EolInfo {
        encoding::eol_from_counts(self.lf, self.crlf, self.cr)
    }
}

/// A large file being read.
pub struct LargeReader {
    file: File,
    decoder: Decoder,
    breaks: LineBreaks,
    had_errors: bool,
    bytes_read: u64,
    size: u64,
    /// Chunks returned so far.
    pub chunks: usize,
    /// The path as the front end gave it (for the content log).
    pub source: String,
}

impl LargeReader {
    /// Opens `path` (in scope, `size` bytes) and guesses its encoding from the first 1 MB,
    /// unless one is forced (Reopen with Encoding).
    pub fn open(
        path: &Path,
        size: u64,
        forced: Option<&'static Encoding>,
        source: &str,
    ) -> io::Result<(LargeReader, encoding::SampleGuess)> {
        let mut file = File::open(path)?;
        let mut sample = Vec::with_capacity(SAMPLE_BYTES);
        (&mut file)
            .take(SAMPLE_BYTES as u64)
            .read_to_end(&mut sample)?;
        let guess = match forced {
            Some(forced) => match Encoding::for_bom(&sample) {
                Some((bom, len)) if bom == forced => encoding::SampleGuess {
                    encoding: forced,
                    bom_len: len,
                    is_binary: false,
                },
                _ => encoding::SampleGuess {
                    encoding: forced,
                    bom_len: 0,
                    is_binary: false,
                },
            },
            None => encoding::guess_from_sample(&sample, size),
        };
        file.seek(SeekFrom::Start(guess.bom_len as u64))?;
        let reader = LargeReader {
            file,
            decoder: guess.encoding.new_decoder_without_bom_handling(),
            breaks: LineBreaks::default(),
            had_errors: false,
            bytes_read: guess.bom_len as u64,
            size,
            chunks: 0,
            source: source.to_string(),
        };
        Ok((reader, guess))
    }

    /// The next chunk of at most `max` bytes of the file.
    pub fn next_chunk(&mut self, max: usize) -> io::Result<Chunk> {
        let mut buf = Vec::with_capacity(max);
        (&mut self.file).take(max as u64).read_to_end(&mut buf)?;
        self.bytes_read += buf.len() as u64;
        // A short read means the end of the file (also if it shrank meanwhile).
        let last = buf.len() < max || self.bytes_read >= self.size;
        let capacity = self
            .decoder
            .max_utf8_buffer_length(buf.len())
            .unwrap_or(buf.len() * 3 + 16);
        let mut decoded = String::with_capacity(capacity);
        let (result, _, replaced) = self.decoder.decode_to_string(&buf, &mut decoded, last);
        debug_assert_eq!(result, CoderResult::InputEmpty);
        self.had_errors |= replaced;
        let text = self.breaks.normalize(&decoded, last);
        self.chunks += 1;
        let info = last.then(|| self.breaks.info());
        Ok(Chunk {
            text,
            done: last,
            bytes_read: self.bytes_read,
            size: self.size,
            eol: info.map(|i| i.eol),
            mixed_eol: info.map(|i| i.mixed),
            had_errors: self.had_errors,
        })
    }
}

/// Why a chunked save failed.
#[derive(Debug)]
pub enum WriteError {
    Io(io::Error),
    Unmappable(Unmappable),
}

/// A large document being saved: LF text in, the file's encoding and line breaks out.
pub struct LargeWriter {
    out: AtomicFile,
    pub encoding: &'static Encoding,
    pub bom: bool,
    pub eol: Eol,
    encoder: Option<Encoder>,
    /// Lines finished in earlier chunks, and characters on the current line (for messages).
    lines: usize,
    column: usize,
    pub bytes_written: u64,
    pub chunks: usize,
    pub started: Instant,
    pub source: String,
}

impl LargeWriter {
    /// Starts the temporary file beside `path` (in scope) and writes the BOM if asked.
    pub fn begin(
        path: &Path,
        encoding: &'static Encoding,
        bom: bool,
        eol: Eol,
        tag: &str,
        source: &str,
    ) -> io::Result<LargeWriter> {
        let out = AtomicFile::create(path, tag)?;
        let utf16 = encoding == UTF_16LE || encoding == UTF_16BE;
        let mut writer = LargeWriter {
            out,
            encoding,
            bom,
            eol,
            encoder: (!utf16 && encoding != encoding_rs::UTF_8).then(|| encoding.new_encoder()),
            lines: 0,
            column: 0,
            bytes_written: 0,
            chunks: 0,
            started: Instant::now(),
            source: source.to_string(),
        };
        if bom {
            // Only UTF-8 and UTF-16 have one (as in `encoding::encode`).
            let bytes = encoding::encode("\u{FEFF}", encoding, false).unwrap_or_default();
            if encoding == encoding_rs::UTF_8 || utf16 {
                writer.put(&bytes)?;
            }
        }
        Ok(writer)
    }

    fn put(&mut self, bytes: &[u8]) -> io::Result<()> {
        self.bytes_written += bytes.len() as u64;
        self.out.write_all(bytes)
    }

    /// Encodes and writes one chunk of LF text.
    pub fn write(&mut self, text: &str) -> Result<(), WriteError> {
        let bytes = if self.encoding == UTF_16LE || self.encoding == UTF_16BE {
            // Our own encoder; it represents every character.
            encoding::encode(&with_eol(text, self.eol), self.encoding, false)
                .map_err(WriteError::Unmappable)?
        } else {
            // ASCII-compatible encodings: LF is the byte 0x0A and never part of another
            // character, so the line breaks are applied to the bytes.
            let encoded = match self.encoder.as_mut() {
                None => text.as_bytes().to_vec(),
                Some(encoder) => encode_part(encoder, text, false).map_err(|(c, read)| {
                    WriteError::Unmappable(self.position(text, read - c.len_utf8(), c))
                })?,
            };
            bytes_with_eol(encoded, self.eol)
        };
        self.put(&bytes).map_err(WriteError::Io)?;
        self.advance(text);
        self.chunks += 1;
        Ok(())
    }

    fn position(&self, text: &str, byte: usize, character: char) -> Unmappable {
        let (line, column) = encoding::position(text, byte);
        Unmappable {
            character,
            line: self.lines + line,
            column: if line == 1 {
                self.column + column
            } else {
                column
            },
        }
    }

    fn advance(&mut self, text: &str) {
        match text.rfind('\n') {
            Some(i) => {
                self.lines += text.matches('\n').count();
                self.column = text[i + 1..].chars().count();
            }
            None => self.column += text.chars().count(),
        }
    }

    /// Finishes the encoder, then renames the temporary file over the target.
    pub fn commit(mut self) -> Result<u64, WriteError> {
        if let Some(encoder) = self.encoder.as_mut() {
            let tail = encode_part(encoder, "", true).unwrap_or_default();
            self.put(&tail).map_err(WriteError::Io)?;
        }
        let size = self.bytes_written;
        self.out.commit().map_err(WriteError::Io)?;
        Ok(size)
    }
}

/// LF text with every LF written as `eol`.
fn with_eol(text: &str, eol: Eol) -> String {
    match eol {
        Eol::Lf => text.to_string(),
        Eol::Crlf => text.replace('\n', "\r\n"),
        Eol::Cr => text.replace('\n', "\r"),
    }
}

fn bytes_with_eol(bytes: Vec<u8>, eol: Eol) -> Vec<u8> {
    match eol {
        Eol::Lf => bytes,
        Eol::Cr => bytes
            .into_iter()
            .map(|b| if b == b'\n' { b'\r' } else { b })
            .collect(),
        Eol::Crlf => {
            let mut out = Vec::with_capacity(bytes.len() + bytes.len() / 32);
            for b in bytes {
                if b == b'\n' {
                    out.push(b'\r');
                }
                out.push(b);
            }
            out
        }
    }
}

/// Encodes `text` with a streaming encoder; `Err((character, bytes read))` on the first
/// character the encoding cannot represent.
fn encode_part(encoder: &mut Encoder, text: &str, last: bool) -> Result<Vec<u8>, (char, usize)> {
    let capacity = encoder
        .max_buffer_length_from_utf8_without_replacement(text.len())
        .unwrap_or(text.len() * 4 + 16);
    let mut out = vec![0u8; capacity];
    let (result, read, written) =
        encoder.encode_from_utf8_without_replacement(text, &mut out, last);
    match result {
        EncoderResult::InputEmpty => {
            out.truncate(written);
            Ok(out)
        }
        EncoderResult::Unmappable(character) => Err((character, read)),
        EncoderResult::OutputFull => unreachable!("encoder buffer sized for the worst case"),
    }
}

/// Open chunked reads and writes, by id.
#[derive(Default)]
pub struct Sessions {
    next: Mutex<u64>,
    pub reads: Mutex<HashMap<u64, LargeReader>>,
    pub writes: Mutex<HashMap<u64, LargeWriter>>,
}

impl Sessions {
    pub fn next_id(&self) -> u64 {
        let mut next = self.next.lock().unwrap_or_else(|e| e.into_inner());
        *next += 1;
        *next
    }
}

/// The files named on the command line: every argument that is not an option or an option's
/// value (`--data-dir`, `--log-level`), relative ones joined to `cwd`. After `--` every
/// argument is a file. The program itself (the first argument) is skipped.
pub fn file_args<I: IntoIterator<Item = OsString>>(args: I, cwd: &Path) -> Vec<PathBuf> {
    const WITH_VALUE: [&str; 2] = [
        semola_core::data_dir::CLI_OPTION,
        semola_core::content::LEVEL_CLI_OPTION,
    ];
    let mut files = Vec::new();
    let mut args = args.into_iter().skip(1);
    let mut options = true;
    while let Some(arg) = args.next() {
        let text = arg.to_string_lossy();
        if options && text == "--" {
            options = false;
            continue;
        }
        if options && text.starts_with('-') {
            if WITH_VALUE.contains(&text.as_ref()) {
                args.next();
            }
            continue;
        }
        if text.is_empty() {
            continue;
        }
        let path = PathBuf::from(&arg);
        files.push(if path.is_absolute() {
            path
        } else {
            cwd.join(path)
        });
    }
    files
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use std::fs;

    fn read_all(
        path: &Path,
        forced: Option<&'static Encoding>,
        chunk: usize,
    ) -> (String, Chunk, encoding::SampleGuess) {
        let size = fs::metadata(path).unwrap().len();
        let (mut reader, guess) = LargeReader::open(path, size, forced, "x").unwrap();
        let mut text = String::new();
        loop {
            let c = reader.next_chunk(chunk).unwrap();
            text.push_str(&c.text);
            if c.done {
                return (text, c, guess);
            }
        }
    }

    #[test]
    fn large_limits_pick_the_mode() {
        let limits = Limits::default();
        assert_eq!(limits.mode(20 * MIB), Mode::Whole);
        assert_eq!(limits.mode(20 * MIB + 1), Mode::Large);
        assert_eq!(limits.mode(256 * MIB), Mode::Large);
        assert_eq!(limits.mode(256 * MIB + 1), Mode::TooLarge);
        // A threshold above the maximum: no file is large, the maximum wins.
        let odd = Limits {
            large_mb: 300,
            max_mb: 100,
        };
        assert_eq!(odd.mode(150 * MIB), Mode::TooLarge);
        assert_eq!(odd.mode(50 * MIB), Mode::Whole);
    }

    #[test]
    fn large_line_breaks_across_chunks() {
        let mut b = LineBreaks::default();
        let mut out = b.normalize("a\r", false);
        out += &b.normalize("\nb\r", false);
        out += &b.normalize("c\nd\r\r\n", false);
        out += &b.normalize("e\r", true);
        assert_eq!(out, "a\nb\nc\nd\n\ne\n");
        assert_eq!((b.lf, b.crlf, b.cr), (1, 2, 3));
        assert_eq!(b.info().eol, Eol::Cr);
        assert!(b.info().mixed);
    }

    #[test]
    fn large_read_in_chunks_matches_the_whole_decode() {
        let tmp = TempDir::new("large-read");
        // Multi-byte characters and CRLF land on every chunk boundary with 7-byte chunks.
        let line = "àé€😀 line\r\n";
        let text = line.repeat(500);
        let cases: [(&str, Vec<u8>, &'static Encoding); 4] = [
            ("utf8.txt", text.as_bytes().to_vec(), encoding_rs::UTF_8),
            (
                "bom.txt",
                [b"\xEF\xBB\xBF".as_slice(), text.as_bytes()].concat(),
                encoding_rs::UTF_8,
            ),
            (
                "utf16.txt",
                encoding::encode(&text, UTF_16LE, true).unwrap(),
                UTF_16LE,
            ),
            (
                "latin.txt",
                encoding::encode(
                    &"àéìòù caffè\r\n".repeat(500),
                    encoding_rs::WINDOWS_1252,
                    false,
                )
                .unwrap(),
                encoding_rs::WINDOWS_1252,
            ),
        ];
        for (name, bytes, expected) in cases {
            let path = tmp.path().join(name);
            fs::write(&path, &bytes).unwrap();
            let whole = crate::files::decode(&bytes, None);
            for chunk in [7, 64, 4096] {
                let (got, last, guess) = read_all(&path, None, chunk);
                assert_eq!(guess.encoding, expected, "{name}");
                assert_eq!(
                    got,
                    whole.text.replace("\r\n", "\n"),
                    "{name} chunk {chunk}"
                );
                assert_eq!(last.eol, Some(Eol::Crlf), "{name}");
                assert_eq!(last.mixed_eol, Some(false));
                assert!(!last.had_errors);
                assert_eq!(last.bytes_read, bytes.len() as u64);
            }
        }
    }

    #[test]
    fn large_read_binary_forced_and_errors() {
        let tmp = TempDir::new("large-misc");
        let path = tmp.path().join("bin.dat");
        fs::write(&path, b"ab\0cd\xFFef").unwrap();
        let (text, last, guess) = read_all(&path, None, 3);
        assert!(guess.is_binary);
        assert_eq!(text, "ab\0cd\u{FFFD}ef");
        assert!(last.had_errors);
        // Reopen with Encoding: forced windows-1252 reads the same bytes as text.
        let path = tmp.path().join("forced.txt");
        fs::write(&path, b"caff\xE8").unwrap();
        let (text, _, guess) = read_all(&path, Some(encoding_rs::WINDOWS_1252), 2);
        assert_eq!(
            (text.as_str(), guess.encoding),
            ("caffè", encoding_rs::WINDOWS_1252)
        );
        // Empty file.
        let path = tmp.path().join("empty.txt");
        fs::write(&path, b"").unwrap();
        let (text, last, _) = read_all(&path, None, 8);
        assert_eq!(
            (text.as_str(), last.done, last.eol),
            ("", true, Some(Eol::Lf))
        );
    }

    #[test]
    fn large_guess_from_sample() {
        use encoding::guess_from_sample as g;
        // A UTF-8 character cut at the end of the sample is still UTF-8.
        let cut = &"aaa€".as_bytes()[..5];
        assert_eq!(g(cut, 100).encoding, encoding_rs::UTF_8);
        assert_eq!(
            g(b"caff\xE8 \xE8 \xE0 tr\xE8s", 100).encoding,
            encoding_rs::WINDOWS_1252
        );
        let utf16: Vec<u8> = "plain text "
            .repeat(20)
            .encode_utf16()
            .flat_map(u16::to_be_bytes)
            .collect();
        assert_eq!(g(&utf16, 10_000).encoding, UTF_16BE);
        assert!(g(b"abc\0def", 100).is_binary);
    }

    fn write_all(
        path: &Path,
        text: &str,
        encoding: &'static Encoding,
        bom: bool,
        eol: Eol,
        chunk: usize,
    ) -> Result<u64, WriteError> {
        let mut w =
            LargeWriter::begin(path, encoding, bom, eol, "t", "x").map_err(WriteError::Io)?;
        let mut rest = text;
        while !rest.is_empty() {
            let mut end = chunk.min(rest.len());
            while !rest.is_char_boundary(end) {
                end += 1;
            }
            w.write(&rest[..end])?;
            rest = &rest[end..];
        }
        w.commit()
    }

    #[test]
    fn large_write_in_chunks_is_byte_identical_to_write_file() {
        let tmp = TempDir::new("large-write");
        let text = "àé€ line one\nline two\n\nend".repeat(300);
        let cases: [(&'static Encoding, bool, Eol, &str); 6] = [
            (encoding_rs::UTF_8, false, Eol::Lf, "αβγ"),
            (encoding_rs::UTF_8, true, Eol::Crlf, "αβγ"),
            (UTF_16LE, true, Eol::Crlf, "αβγ"),
            (UTF_16BE, false, Eol::Cr, "αβγ"),
            (encoding_rs::WINDOWS_1252, false, Eol::Crlf, "aei"),
            (encoding_rs::SHIFT_JIS, false, Eol::Crlf, "日本語"),
        ];
        for (encoding, bom, eol, extra) in cases {
            let text = text.clone() + extra;
            let text = if encoding == encoding_rs::SHIFT_JIS {
                text.replace(['à', 'é', '€'], "x")
            } else {
                text
            };
            let expected = crate::files::encode(&text, encoding, bom, eol, Path::new("x")).unwrap();
            for chunk in [5, 100, 1 << 20] {
                let path = tmp.path().join("out.txt");
                let size = write_all(&path, &text, encoding, bom, eol, chunk).unwrap();
                assert_eq!(
                    fs::read(&path).unwrap(),
                    expected,
                    "{} {eol:?} chunk {chunk}",
                    encoding.name()
                );
                assert_eq!(size, expected.len() as u64);
            }
        }
    }

    #[test]
    fn large_write_unmappable_names_line_and_column_and_keeps_the_file() {
        let tmp = TempDir::new("large-unmappable");
        let path = tmp.path().join("old.txt");
        fs::write(&path, b"old").unwrap();
        let text = "one\ntwo\nthree ab€cd\n";
        let err = write_all(&path, text, encoding_rs::ISO_8859_2, false, Eol::Lf, 4).unwrap_err();
        match err {
            WriteError::Unmappable(u) => {
                assert_eq!((u.character, u.line, u.column), ('€', 3, 9));
            }
            WriteError::Io(e) => panic!("{e}"),
        }
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(fs::read_dir(tmp.path()).unwrap().count(), 1);
    }

    #[test]
    fn large_file_args_skip_options_and_values() {
        let cwd = Path::new("/work");
        let args = |v: &[&str]| v.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(
            file_args(
                args(&[
                    "app",
                    "--data-dir",
                    "/d",
                    "a.txt",
                    "--log-level=debug",
                    "/abs/b.txt",
                    "-psn_0_1",
                    "--log-level",
                    "warn",
                    "--",
                    "-dash.txt"
                ]),
                cwd
            ),
            vec![
                PathBuf::from("/work/a.txt"),
                PathBuf::from("/abs/b.txt"),
                PathBuf::from("/work/-dash.txt")
            ]
        );
        assert!(file_args(args(&["app"]), cwd).is_empty());
    }
}
