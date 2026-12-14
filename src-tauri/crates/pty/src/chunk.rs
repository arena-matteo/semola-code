//! Turns the bytes read from a terminal into text without splitting a UTF-8 character
//! (m1-terminal-backend, THINK decision 1): an incomplete character at the end of a read waits
//! for the next one; invalid bytes become U+FFFD.

/// The most bytes read at once.
pub const READ_SIZE: usize = 8 * 1024;

#[derive(Debug, Default)]
pub struct Utf8Chunker {
    pending: Vec<u8>,
}

impl Utf8Chunker {
    /// The text of the bytes read so far, keeping back an incomplete final character.
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.pending.extend_from_slice(bytes);
        let mut out = String::with_capacity(self.pending.len());
        let mut rest: &[u8] = &self.pending;
        loop {
            match std::str::from_utf8(rest) {
                Ok(text) => {
                    out.push_str(text);
                    rest = &[];
                    break;
                }
                Err(e) => {
                    let (valid, after) = rest.split_at(e.valid_up_to());
                    out.push_str(std::str::from_utf8(valid).unwrap_or_default());
                    match e.error_len() {
                        Some(n) => {
                            out.push('\u{FFFD}');
                            rest = &after[n..];
                        }
                        None => {
                            rest = after;
                            break;
                        }
                    }
                }
            }
        }
        self.pending = rest.to_vec();
        out
    }

    /// Whatever is held back, when the terminal ends.
    pub fn finish(&mut self) -> String {
        let out = String::from_utf8_lossy(&self.pending).into_owned();
        self.pending.clear();
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_character_split_between_reads_waits_for_its_end() {
        let bytes = "aé€😀b".as_bytes();
        for cut in 0..=bytes.len() {
            let mut c = Utf8Chunker::default();
            let mut text = c.push(&bytes[..cut]);
            text.push_str(&c.push(&bytes[cut..]));
            text.push_str(&c.finish());
            assert_eq!(text, "aé€😀b", "cut at {cut}");
        }
        let mut c = Utf8Chunker::default();
        assert_eq!(c.push(&[b'x', 0xE2, 0x82]), "x");
        assert_eq!(c.push(&[0xAC]), "€");
    }

    #[test]
    fn invalid_bytes_become_replacement_characters() {
        let mut c = Utf8Chunker::default();
        assert_eq!(
            c.push(&[b'a', 0xFF, b'b', 0xC3, b'c']),
            "a\u{FFFD}b\u{FFFD}c"
        );
        assert_eq!(c.push(&[0xF0, 0x9F]), "");
        assert_eq!(c.finish(), "\u{FFFD}");
        assert_eq!(c.finish(), "");
    }
}
