//! Text encodings and line breaks (m1-encoding-eol, THINK decisions 1-4).
//!
//! Reading: BOM (UTF-8, UTF-16LE/BE), UTF-16 without BOM, binary sniffing, UTF-8, then a guess by
//! `chardetng`; any WHATWG encoding can be forced (Reopen with Encoding). Saving: UTF-8, our own
//! UTF-16 encoder (`encoding_rs` writes UTF-16 as UTF-8), or `encoding_rs`'s encoder; a character
//! the encoding cannot represent is an error, never a silent replacement. Line breaks: LF, CRLF
//! and CR, the most frequent wins.
use chardetng::{EncodingDetector, Iso2022JpDetection, Utf8Detection};
use encoding_rs::{EncoderResult, Encoding, UTF_16BE, UTF_16LE, UTF_8};
use serde::{Deserialize, Serialize};

/// Bytes looked at for NUL to tell binary files (and UTF-16 without BOM).
pub const SNIFF_BYTES: usize = 8 * 1024;

/// Line-break style of a document.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum Eol {
    Lf,
    Crlf,
    Cr,
}

/// What the line breaks of a text are.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct EolInfo {
    pub eol: Eol,
    /// More than one kind was found.
    pub mixed: bool,
}

/// Counts LF, CRLF and CR; the most frequent wins (ties: LF, then CRLF, then CR); LF without
/// any line break.
pub fn detect_eol(text: &str) -> EolInfo {
    let (mut lf, mut crlf, mut cr) = (0usize, 0usize, 0usize);
    let bytes = text.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'\r' if bytes.get(i + 1) == Some(&b'\n') => {
                crlf += 1;
                i += 1;
            }
            b'\r' => cr += 1,
            b'\n' => lf += 1,
            _ => {}
        }
        i += 1;
    }
    eol_from_counts(lf, crlf, cr)
}

/// The most frequent line break from counts (ties: LF, then CRLF, then CR); LF without any.
pub fn eol_from_counts(lf: usize, crlf: usize, cr: usize) -> EolInfo {
    let kinds = [lf, crlf, cr].iter().filter(|&&n| n > 0).count();
    let eol = if crlf > lf && crlf >= cr {
        Eol::Crlf
    } else if cr > lf && cr > crlf {
        Eol::Cr
    } else {
        Eol::Lf
    };
    EolInfo {
        eol,
        mixed: kinds > 1,
    }
}

/// Every line break (LF, CRLF or CR) written as `eol`.
pub fn apply_eol(text: &str, eol: Eol) -> String {
    let lf = text.replace("\r\n", "\n").replace('\r', "\n");
    match eol {
        Eol::Lf => lf,
        Eol::Crlf => lf.replace('\n', "\r\n"),
        Eol::Cr => lf.replace('\n', "\r"),
    }
}

/// A decoded file.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decoded {
    pub text: String,
    /// WHATWG name, e.g. `UTF-8`, `UTF-16LE`, `windows-1252`.
    pub encoding: &'static str,
    pub had_bom: bool,
    /// Bytes that could not be decoded were replaced with U+FFFD.
    pub had_errors: bool,
    /// NUL in the first 8 KB (not UTF-16): shown read-only.
    pub is_binary: bool,
}

/// The encodings offered to the user: everything `encoding_rs` decodes that we can also save.
/// `replacement` and `x-user-defined` are left out (not real file encodings).
pub const ENCODINGS: &[&Encoding] = &[
    encoding_rs::UTF_8,
    encoding_rs::UTF_16LE,
    encoding_rs::UTF_16BE,
    encoding_rs::WINDOWS_1252,
    encoding_rs::ISO_8859_15,
    encoding_rs::WINDOWS_1250,
    encoding_rs::SHIFT_JIS,
    encoding_rs::GBK,
    encoding_rs::BIG5,
    encoding_rs::EUC_KR,
    encoding_rs::KOI8_R,
    encoding_rs::IBM866,
    encoding_rs::ISO_8859_2,
    encoding_rs::ISO_8859_3,
    encoding_rs::ISO_8859_4,
    encoding_rs::ISO_8859_5,
    encoding_rs::ISO_8859_6,
    encoding_rs::ISO_8859_7,
    encoding_rs::ISO_8859_8,
    encoding_rs::ISO_8859_8_I,
    encoding_rs::ISO_8859_10,
    encoding_rs::ISO_8859_13,
    encoding_rs::ISO_8859_14,
    encoding_rs::ISO_8859_16,
    encoding_rs::KOI8_U,
    encoding_rs::MACINTOSH,
    encoding_rs::WINDOWS_874,
    encoding_rs::WINDOWS_1251,
    encoding_rs::WINDOWS_1253,
    encoding_rs::WINDOWS_1254,
    encoding_rs::WINDOWS_1255,
    encoding_rs::WINDOWS_1256,
    encoding_rs::WINDOWS_1257,
    encoding_rs::WINDOWS_1258,
    encoding_rs::X_MAC_CYRILLIC,
    encoding_rs::GB18030,
    encoding_rs::EUC_JP,
    encoding_rs::ISO_2022_JP,
];

/// The names of [`ENCODINGS`], for `list_encodings`.
pub fn encoding_names() -> Vec<&'static str> {
    ENCODINGS.iter().map(|e| e.name()).collect()
}

/// An encoding from a WHATWG name or label (`utf-8`, `latin1`, `Shift_JIS`…), if offered.
pub fn lookup(label: &str) -> Option<&'static Encoding> {
    Encoding::for_label(label.trim().as_bytes()).filter(|e| ENCODINGS.contains(e))
}

/// UTF-16 without BOM: in the sniffed bytes, NUL only at odd (LE) or only at even (BE)
/// positions, and at half of them at least (mostly Latin text, where every other byte is 0);
/// the whole file must decode cleanly. Other UTF-16 files without BOM need Reopen with Encoding.
fn utf16_without_bom(bytes: &[u8]) -> Option<&'static Encoding> {
    if !bytes.len().is_multiple_of(2) {
        return None;
    }
    let encoding = utf16_pattern(bytes)?;
    let (_, had_errors) = encoding.decode_without_bom_handling(bytes);
    (!had_errors).then_some(encoding)
}

/// How a large file is decoded, from its first bytes only (m1-large-file-mode, THINK
/// decision 2).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SampleGuess {
    pub encoding: &'static Encoding,
    /// Bytes of the BOM to skip (0 without one).
    pub bom_len: usize,
    /// NUL in the first 8 KB: decoded as lossy UTF-8 and shown read-only.
    pub is_binary: bool,
}

/// The encoding of a file from `sample`, its first bytes (1 MB for large files), and its total
/// length: the same order as [`decode`], with the checks that need the whole file made on the
/// sample. UTF-8 is accepted when the sample is valid apart from a character cut at its end.
pub fn guess_from_sample(sample: &[u8], total_len: u64) -> SampleGuess {
    let guess = |encoding, bom_len, is_binary| SampleGuess {
        encoding,
        bom_len,
        is_binary,
    };
    if let Some((encoding, bom_len)) = Encoding::for_bom(sample) {
        return guess(encoding, bom_len, false);
    }
    if total_len.is_multiple_of(2) {
        let even = &sample[..sample.len() - sample.len() % 2];
        if let Some(encoding) = utf16_pattern(even) {
            // A surrogate pair cut at the end of the sample is not an error.
            let body = &even[..even.len().saturating_sub(2)];
            if !encoding.decode_without_bom_handling(body).1 {
                return guess(encoding, 0, false);
            }
        }
    }
    if sample[..sample.len().min(SNIFF_BYTES)].contains(&0) {
        return guess(UTF_8, 0, true);
    }
    match std::str::from_utf8(sample) {
        Ok(_) => return guess(UTF_8, 0, false),
        // Only an incomplete character at the very end.
        Err(e) if e.error_len().is_none() => return guess(UTF_8, 0, false),
        Err(_) => {}
    }
    let mut detector = EncodingDetector::new(Iso2022JpDetection::Deny);
    detector.feed(sample, total_len as usize <= sample.len());
    let encoding = detector.guess(None, Utf8Detection::Allow);
    let encoding = if ENCODINGS.contains(&encoding) {
        encoding
    } else {
        encoding_rs::WINDOWS_1252
    };
    guess(encoding, 0, false)
}

/// UTF-16 by the position of NUL bytes in the sniffed part (see [`utf16_without_bom`]).
fn utf16_pattern(bytes: &[u8]) -> Option<&'static Encoding> {
    if bytes.len() < 2 {
        return None;
    }
    let sniff = &bytes[..bytes.len().min(SNIFF_BYTES)];
    let (mut even, mut odd) = (0usize, 0usize);
    for (i, b) in sniff.iter().enumerate() {
        if *b == 0 {
            if i.is_multiple_of(2) {
                even += 1;
            } else {
                odd += 1;
            }
        }
    }
    let positions = sniff.len() / 2;
    let enough = |n: usize| n > 0 && n * 2 > positions;
    match (even, odd) {
        (0, n) if enough(n) => Some(UTF_16LE),
        (n, 0) if enough(n) => Some(UTF_16BE),
        _ => None,
    }
}

fn decoded(encoding: &'static Encoding, body: &[u8], had_bom: bool) -> Decoded {
    let (text, had_errors) = encoding.decode_without_bom_handling(body);
    Decoded {
        text: text.into_owned(),
        encoding: encoding.name(),
        had_bom,
        had_errors,
        is_binary: false,
    }
}

/// Decodes file bytes, detecting the encoding (THINK decision 1).
pub fn decode(bytes: &[u8]) -> Decoded {
    if let Some((encoding, bom_len)) = Encoding::for_bom(bytes) {
        return decoded(encoding, &bytes[bom_len..], true);
    }
    if let Some(encoding) = utf16_without_bom(bytes) {
        return decoded(encoding, bytes, false);
    }
    if bytes[..bytes.len().min(SNIFF_BYTES)].contains(&0) {
        let text = String::from_utf8_lossy(bytes);
        let had_errors = matches!(text, std::borrow::Cow::Owned(_));
        return Decoded {
            text: text.into_owned(),
            encoding: UTF_8.name(),
            had_bom: false,
            had_errors,
            is_binary: true,
        };
    }
    if std::str::from_utf8(bytes).is_ok() {
        return decoded(UTF_8, bytes, false);
    }
    let mut detector = EncodingDetector::new(Iso2022JpDetection::Deny);
    detector.feed(bytes, true);
    let guess = detector.guess(None, Utf8Detection::Allow);
    // A guess we do not offer (should not happen) falls back to windows-1252, which decodes
    // any byte.
    let encoding = if ENCODINGS.contains(&guess) {
        guess
    } else {
        encoding_rs::WINDOWS_1252
    };
    decoded(encoding, bytes, false)
}

/// Decodes with a chosen encoding (Reopen with Encoding); a matching BOM is skipped.
pub fn decode_as(bytes: &[u8], encoding: &'static Encoding) -> Decoded {
    match Encoding::for_bom(bytes) {
        Some((bom, len)) if bom == encoding => decoded(encoding, &bytes[len..], true),
        _ => decoded(encoding, bytes, false),
    }
}

/// A character the target encoding cannot represent.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unmappable {
    pub character: char,
    /// 1-based.
    pub line: usize,
    /// 1-based, in characters.
    pub column: usize,
}

impl std::fmt::Display for Unmappable {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "'{}' (U+{:04X}) at line {}, column {} cannot be represented",
            self.character, self.character as u32, self.line, self.column
        )
    }
}

/// 1-based line and column (in characters) of `byte` in `text`.
pub fn position(text: &str, byte: usize) -> (usize, usize) {
    let before = &text[..byte];
    let line = before.matches('\n').count() + before.matches('\r').count()
        - before.matches("\r\n").count()
        + 1;
    let start = before.rfind(['\n', '\r']).map_or(0, |i| i + 1);
    (line, before[start..].chars().count() + 1)
}

/// Encodes text (line breaks already applied) in `encoding`, with a BOM if asked and possible
/// (UTF-8, UTF-16). Errors on the first character the encoding cannot represent.
pub fn encode(text: &str, encoding: &'static Encoding, bom: bool) -> Result<Vec<u8>, Unmappable> {
    if encoding == UTF_16LE || encoding == UTF_16BE {
        let little = encoding == UTF_16LE;
        let mut out = Vec::with_capacity(text.len() * 2 + 2);
        let mut push = |unit: u16| {
            out.extend_from_slice(&if little {
                unit.to_le_bytes()
            } else {
                unit.to_be_bytes()
            })
        };
        if bom {
            push(0xFEFF);
        }
        for unit in text.encode_utf16() {
            push(unit);
        }
        return Ok(out);
    }
    if encoding == UTF_8 {
        let mut out = Vec::with_capacity(text.len() + 3);
        if bom {
            out.extend_from_slice(b"\xEF\xBB\xBF");
        }
        out.extend_from_slice(text.as_bytes());
        return Ok(out);
    }
    let mut encoder = encoding.new_encoder();
    let capacity = encoder
        .max_buffer_length_from_utf8_without_replacement(text.len())
        .unwrap_or(text.len() * 4 + 16);
    let mut out = vec![0u8; capacity];
    let (result, read, written) =
        encoder.encode_from_utf8_without_replacement(text, &mut out, true);
    match result {
        EncoderResult::InputEmpty => {
            out.truncate(written);
            Ok(out)
        }
        EncoderResult::Unmappable(character) => {
            let (line, column) = position(text, read - character.len_utf8());
            Err(Unmappable {
                character,
                line,
                column,
            })
        }
        // The buffer was sized for the worst case.
        EncoderResult::OutputFull => unreachable!("encoder buffer sized for the worst case"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn encoding_eol_majority_mixed_and_ties() {
        assert_eq!(
            detect_eol("a"),
            EolInfo {
                eol: Eol::Lf,
                mixed: false
            }
        );
        assert_eq!(
            detect_eol("a\r\nb\r\n"),
            EolInfo {
                eol: Eol::Crlf,
                mixed: false
            }
        );
        assert_eq!(
            detect_eol("a\rb\r"),
            EolInfo {
                eol: Eol::Cr,
                mixed: false
            }
        );
        assert_eq!(
            detect_eol("a\r\nb\r\nc\n"),
            EolInfo {
                eol: Eol::Crlf,
                mixed: true
            }
        );
        assert_eq!(
            detect_eol("a\nb\r\n"),
            EolInfo {
                eol: Eol::Lf,
                mixed: true
            }
        );
        assert_eq!(
            detect_eol("a\r\nb\r"),
            EolInfo {
                eol: Eol::Crlf,
                mixed: true
            }
        );
        assert_eq!(
            detect_eol("a\rb\rc\n"),
            EolInfo {
                eol: Eol::Cr,
                mixed: true
            }
        );
        assert_eq!(apply_eol("a\r\nb\rc\nd", Eol::Crlf), "a\r\nb\r\nc\r\nd");
        assert_eq!(apply_eol("a\r\nb\rc\nd", Eol::Cr), "a\rb\rc\rd");
        assert_eq!(apply_eol("a\r\nb\rc\nd", Eol::Lf), "a\nb\nc\nd");
    }

    #[test]
    fn encoding_list_has_unique_names_without_pseudo_encodings() {
        let names = encoding_names();
        let unique: std::collections::BTreeSet<_> = names.iter().collect();
        assert_eq!(unique.len(), names.len());
        assert_eq!(names.len(), 38);
        assert_eq!(
            &names[..4],
            ["UTF-8", "UTF-16LE", "UTF-16BE", "windows-1252"]
        );
        assert!(!names.contains(&"replacement") && !names.contains(&"x-user-defined"));
        assert_eq!(lookup("latin1").unwrap().name(), "windows-1252");
        assert_eq!(lookup(" utf-8 ").unwrap().name(), "UTF-8");
        assert!(lookup("x-user-defined").is_none());
        assert!(lookup("klingon").is_none());
    }

    #[test]
    fn encoding_unmappable_character_reports_line_and_column() {
        let err = encode("caffè\nok €\nπ", encoding_rs::ISO_8859_2, false).unwrap_err();
        assert_eq!(err.character, 'è');
        assert_eq!((err.line, err.column), (1, 5));
        let err = encode("ab\r\ncd\rxyπ", encoding_rs::WINDOWS_1252, false).unwrap_err();
        assert_eq!((err.character, err.line, err.column), ('π', 3, 3));
        assert_eq!(
            err.to_string(),
            "'π' (U+03C0) at line 3, column 3 cannot be represented"
        );
    }
}
