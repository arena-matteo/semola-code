//! Names for new files and folders (m1-explorer-create, THINK decision 1). This check is the
//! authoritative one; `src/lib/explorer/names.ts` applies the same rules for instant feedback,
//! and both are tested against `src/lib/explorer/name-cases.json`.
//!
//! A name may hold several segments (`x/y`, and `x\y` on Windows): the missing folders are
//! created. Some rules always refuse a name; the Windows rules refuse it on Windows and only warn
//! elsewhere (owner's decision), since the file could not be used there.

use serde::Serialize;

/// The system whose rules apply.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NameOs {
    Windows,
    /// Linux, macOS and the other Unix systems.
    Unix,
}

impl NameOs {
    pub fn current() -> Self {
        if cfg!(windows) {
            NameOs::Windows
        } else {
            NameOs::Unix
        }
    }
}

/// Why a name is refused, or what a warning is about.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum NameIssue {
    /// Nothing typed.
    Empty,
    /// An empty segment: `a//b`, or a separator at the start or end of a segment list.
    EmptySegment,
    /// `.` or `..` as a segment.
    DotSegment,
    /// The name starts with a separator.
    Absolute,
    /// A control character (NUL included).
    Control,
    /// A segment longer than 255 bytes.
    TooLong,
    /// Windows: `CON`, `PRN`, `AUX`, `NUL`, `COM1`-`COM9`, `LPT1`-`LPT9`, with or without an
    /// extension, in any case.
    Reserved,
    /// Windows: a segment ending with a dot or a space.
    TrailingDotOrSpace,
    /// Windows: one of `< > : " | ? *`, or `\` on other systems (a separator on Windows).
    InvalidChar,
}

/// One problem and the segment it is in.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize, ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct NameProblem {
    pub issue: NameIssue,
    pub segment: String,
}

const RESERVED: [&str; 22] = [
    "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
    "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
];
const WINDOWS_CHARS: [char; 7] = ['<', '>', ':', '"', '|', '?', '*'];
pub const MAX_SEGMENT_BYTES: usize = 255;

fn is_separator(c: char, os: NameOs) -> bool {
    c == '/' || (os == NameOs::Windows && c == '\\')
}

/// The segments of a name, split on the separators of `os`.
pub fn segments(name: &str, os: NameOs) -> Vec<&str> {
    name.split(|c| is_separator(c, os)).collect()
}

/// The Windows rules a segment breaks.
fn windows_issues(segment: &str, os: NameOs) -> Vec<NameIssue> {
    let mut issues = Vec::new();
    let stem = segment.split('.').next().unwrap_or("").trim_end();
    if RESERVED.iter().any(|r| r.eq_ignore_ascii_case(stem)) {
        issues.push(NameIssue::Reserved);
    }
    if segment.ends_with('.') || segment.ends_with(' ') {
        issues.push(NameIssue::TrailingDotOrSpace);
    }
    if segment
        .chars()
        .any(|c| WINDOWS_CHARS.contains(&c) || (os == NameOs::Unix && c == '\\'))
    {
        issues.push(NameIssue::InvalidChar);
    }
    issues
}

/// Checks a name typed for a new entry: `Err` with the first problem that refuses it, or the
/// warnings (Windows rules on other systems), each once per segment, in order.
pub fn check_name(name: &str, os: NameOs) -> Result<Vec<NameProblem>, NameProblem> {
    let refuse = |issue, segment: &str| NameProblem {
        issue,
        segment: segment.to_string(),
    };
    if name.is_empty() {
        return Err(refuse(NameIssue::Empty, ""));
    }
    if name.starts_with(|c| is_separator(c, os)) {
        return Err(refuse(NameIssue::Absolute, name));
    }
    let mut warnings = Vec::new();
    for segment in segments(name, os) {
        if segment.is_empty() {
            return Err(refuse(NameIssue::EmptySegment, segment));
        }
        if segment == "." || segment == ".." {
            return Err(refuse(NameIssue::DotSegment, segment));
        }
        if segment.chars().any(char::is_control) {
            return Err(refuse(NameIssue::Control, segment));
        }
        if segment.len() > MAX_SEGMENT_BYTES {
            return Err(refuse(NameIssue::TooLong, segment));
        }
        let issues = windows_issues(segment, os);
        if os == NameOs::Windows {
            if let Some(issue) = issues.first() {
                return Err(refuse(*issue, segment));
            }
        } else {
            warnings.extend(issues.into_iter().map(|issue| refuse(issue, segment)));
        }
    }
    Ok(warnings)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    /// The shared cases (also read by `src/lib/explorer/names.test.ts`).
    const CASES: &str = include_str!("../../../../src/lib/explorer/name-cases.json");

    fn issue_name(issue: NameIssue) -> String {
        serde_json::to_value(issue)
            .unwrap()
            .as_str()
            .unwrap()
            .to_string()
    }

    /// `ok`, `warn:<issue>,<issue>` or `error:<issue>`, as written in the fixture.
    fn outcome(name: &str, os: NameOs) -> String {
        match check_name(name, os) {
            Ok(w) if w.is_empty() => "ok".into(),
            Ok(w) => format!(
                "warn:{}",
                w.iter()
                    .map(|p| issue_name(p.issue))
                    .collect::<Vec<_>>()
                    .join(",")
            ),
            Err(p) => format!("error:{}", issue_name(p.issue)),
        }
    }

    #[test]
    fn names_follow_the_shared_cases_on_windows_and_unix() {
        let cases: Value = serde_json::from_str(CASES).unwrap();
        let cases = cases["cases"].as_array().unwrap();
        assert!(cases.len() >= 30, "{}", cases.len());
        for case in cases {
            let name = case["name"].as_str().unwrap();
            for (os, key) in [(NameOs::Windows, "windows"), (NameOs::Unix, "unix")] {
                assert_eq!(
                    outcome(name, os),
                    case[key].as_str().unwrap(),
                    "{name:?} on {key}"
                );
            }
        }
    }

    #[test]
    fn a_long_segment_is_refused_by_bytes_not_characters() {
        let ok = "a".repeat(MAX_SEGMENT_BYTES);
        assert_eq!(check_name(&ok, NameOs::Unix), Ok(vec![]));
        // 128 two-byte letters: 128 characters, 256 bytes.
        let long = "é".repeat(128);
        assert_eq!(
            check_name(&long, NameOs::Unix).unwrap_err().issue,
            NameIssue::TooLong
        );
        assert_eq!(
            check_name(&format!("x/{long}"), NameOs::Windows)
                .unwrap_err()
                .segment,
            long
        );
    }

    #[test]
    fn segments_split_on_the_systems_separators() {
        assert_eq!(segments("x/y", NameOs::Unix), ["x", "y"]);
        assert_eq!(segments("x\\y", NameOs::Unix), ["x\\y"]);
        assert_eq!(segments("x\\y/z", NameOs::Windows), ["x", "y", "z"]);
        // Each warning names its segment.
        assert_eq!(
            check_name("aux/b?", NameOs::Unix),
            Ok(vec![
                NameProblem {
                    issue: NameIssue::Reserved,
                    segment: "aux".into()
                },
                NameProblem {
                    issue: NameIssue::InvalidChar,
                    segment: "b?".into()
                },
            ])
        );
    }
}
