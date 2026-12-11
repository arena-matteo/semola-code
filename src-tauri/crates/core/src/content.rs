//! Content capture for the activity log (THINK decisions 4-6): file contents, edits, clipboard,
//! environment and settings, plus terminal session files. Every text is redacted before it is
//! written; above 1 MB only the first 1 MB is kept, with the full size and SHA-256.

use crate::logging::{event, EVENT_TARGET};
use crate::redact::{PromptFilter, Redactor};
use serde::Deserialize;
use serde_json::{json, Map, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::fmt::Write as _;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

/// Largest text logged in full by one content event.
pub const MAX_CONTENT_BYTES: usize = 1024 * 1024;
/// `log` target of content events.
pub const CONTENT_TARGET: &str = "semola::content";
/// Setting that turns content capture on or off (default on).
pub const CAPTURE_SETTING: &str = "log.captureContent";
/// Setting with the log level (`error`, `warn`, `info`, `debug`, `trace`; default `info`).
pub const LEVEL_SETTING: &str = "log.level";
/// Command-line option and environment variable overriding the log level.
pub const LEVEL_CLI_OPTION: &str = "--log-level";
pub const LEVEL_ENV_VAR: &str = "SEMOLA_LOG";
/// Folder of terminal session files inside the log folder.
pub const TERMINAL_DIR_NAME: &str = "terminal";

/// What a content event holds.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum ContentKind {
    File,
    Edit,
    Clipboard,
    Env,
    Settings,
}

impl ContentKind {
    pub fn as_str(self) -> &'static str {
        match self {
            ContentKind::File => "file",
            ContentKind::Edit => "edit",
            ContentKind::Clipboard => "clipboard",
            ContentKind::Env => "env",
            ContentKind::Settings => "settings",
        }
    }
}

/// Logging options read once at startup.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LogConfig {
    pub capture_content: bool,
    pub level: log::LevelFilter,
    /// Invalid values that were ignored, to be logged as warnings.
    pub warnings: Vec<String>,
}

impl Default for LogConfig {
    fn default() -> Self {
        LogConfig {
            capture_content: true,
            level: log::LevelFilter::Info,
            warnings: Vec::new(),
        }
    }
}

fn parse_level(text: &str) -> Option<log::LevelFilter> {
    match text.trim().to_ascii_lowercase().as_str() {
        "error" => Some(log::LevelFilter::Error),
        "warn" => Some(log::LevelFilter::Warn),
        "info" => Some(log::LevelFilter::Info),
        "debug" => Some(log::LevelFilter::Debug),
        "trace" => Some(log::LevelFilter::Trace),
        _ => None,
    }
}

/// Options from `settings.json`, then the level from `SEMOLA_LOG`, then from `--log-level`
/// (the last valid one wins). Invalid values are ignored with a warning.
pub fn config_from(
    settings: &Value,
    env_level: Option<&str>,
    cli_level: Option<&str>,
) -> LogConfig {
    let mut config = LogConfig::default();
    match settings.get(CAPTURE_SETTING) {
        None => {}
        Some(Value::Bool(b)) => config.capture_content = *b,
        Some(other) => config.warnings.push(format!(
            "{CAPTURE_SETTING} must be true or false, not {other}; using true"
        )),
    }
    let sources = [
        (
            LEVEL_SETTING,
            settings.get(LEVEL_SETTING).map(|v| {
                v.as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| v.to_string())
            }),
        ),
        (LEVEL_ENV_VAR, env_level.map(str::to_string)),
        (LEVEL_CLI_OPTION, cli_level.map(str::to_string)),
    ];
    for (name, value) in sources {
        let Some(value) = value else { continue };
        match parse_level(&value) {
            Some(level) => config.level = level,
            None => config.warnings.push(format!(
                "{name} must be error, warn, info, debug or trace, not '{value}'; ignored"
            )),
        }
    }
    config
}

/// Value of `--name <v>` or `--name=<v>` (the first argument, the program, is skipped).
pub fn cli_option<I: IntoIterator<Item = OsString>>(args: I, name: &str) -> Option<String> {
    let mut args = args.into_iter().skip(1);
    while let Some(arg) = args.next() {
        let text = arg.to_string_lossy().into_owned();
        if text == name {
            return args.next().map(|v| v.to_string_lossy().into_owned());
        }
        if let Some(value) = text.strip_prefix(name).and_then(|r| r.strip_prefix('=')) {
            return Some(value.to_string());
        }
    }
    None
}

/// Lowercase hex SHA-256.
pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(64);
    for b in Sha256::digest(bytes).iter() {
        let _ = write!(out, "{b:02x}");
    }
    out
}

/// Longest prefix of `text` of at most `max` bytes that ends on a character boundary.
fn prefix(text: &str, max: usize) -> &str {
    if text.len() <= max {
        return text;
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// Message of a content event. The text is redacted before it is embedded, so secrets inside
/// it are found before JSON escaping hides their shape.
pub fn content_message(
    config: &LogConfig,
    redactor: &Redactor,
    kind: ContentKind,
    source: &str,
    text: &str,
) -> String {
    let mut fields = Map::new();
    fields.insert("kind".into(), kind.as_str().into());
    fields.insert("source".into(), redactor.redact(source).into());
    fields.insert("bytes".into(), text.len().into());
    if !config.capture_content {
        fields.insert("captured".into(), false.into());
    } else if text.len() <= MAX_CONTENT_BYTES {
        fields.insert("text".into(), redactor.redact(text).into());
    } else {
        fields.insert("truncated".into(), true.into());
        fields.insert("sha256".into(), sha256_hex(text.as_bytes()).into());
        fields.insert(
            "text".into(),
            redactor.redact(prefix(text, MAX_CONTENT_BYTES)).into(),
        );
    }
    event("content", &Value::Object(fields))
}

/// Writes a content event.
pub fn log_content(config: &LogConfig, kind: ContentKind, source: &str, text: &str) {
    log::info!(
        target: CONTENT_TARGET,
        "{}",
        content_message(config, crate::redact::global(), kind, source, text)
    );
}

/// Message of the startup environment event: every variable, sensitive values redacted;
/// only the count when content capture is off.
pub fn env_message<I: IntoIterator<Item = (OsString, OsString)>>(
    config: &LogConfig,
    redactor: &Redactor,
    vars: I,
) -> String {
    let vars: BTreeMap<String, String> = vars
        .into_iter()
        .map(|(n, v)| {
            let name = n.to_string_lossy().into_owned();
            let value = redactor.redact_env_var(&name, &v.to_string_lossy());
            (name, value)
        })
        .collect();
    if config.capture_content {
        event("env", &json!({ "vars": vars }))
    } else {
        event("env", &json!({ "count": vars.len(), "captured": false }))
    }
}

/// Logs the environment of this process (once, at startup).
pub fn log_environment(config: &LogConfig) {
    log::info!(
        target: EVENT_TARGET,
        "{}",
        env_message(config, crate::redact::global(), std::env::vars_os())
    );
}

/// One terminal session's log: `<data>/logs/terminal/<launch>-<terminal>.log`, one line per
/// chunk, `<time> IN|OUT <JSON string>`. Input typed after a password prompt is hidden, and
/// everything is redacted. For `m1-terminal-backend`.
pub struct TerminalLog {
    path: PathBuf,
    file: File,
    filter: PromptFilter,
    capture_content: bool,
    clock: Clock,
}

/// The time written at the start of each terminal-log line (the app passes the log's own local
/// time, `log_plugin::local_now`).
pub type Clock = fn() -> String;

impl TerminalLog {
    /// `terminal` may hold only letters, digits, `-` and `_`.
    pub fn create(
        log_dir: &Path,
        launch: &str,
        terminal: &str,
        capture_content: bool,
        clock: Clock,
    ) -> io::Result<Self> {
        let safe = |s: &str| {
            !s.is_empty()
                && s.chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        };
        if !safe(launch) || !safe(terminal) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "invalid terminal log name",
            ));
        }
        let dir = log_dir.join(TERMINAL_DIR_NAME);
        fs::create_dir_all(&dir)?;
        let path = dir.join(format!("{launch}-{terminal}.log"));
        let file = OpenOptions::new().create(true).append(true).open(&path)?;
        Ok(TerminalLog {
            path,
            file,
            filter: PromptFilter::default(),
            capture_content,
            clock,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Records output shown by the terminal.
    pub fn output(&mut self, text: &str) -> io::Result<()> {
        self.filter.observe_output(text);
        self.write("OUT", text)
    }

    /// Records input typed by the user.
    pub fn input(&mut self, text: &str) -> io::Result<()> {
        let visible = self.filter.filter_input(text);
        if visible.is_empty() {
            return Ok(());
        }
        self.write("IN", &visible)
    }

    fn write(&mut self, direction: &str, text: &str) -> io::Result<()> {
        let now = (self.clock)();
        let body = if self.capture_content {
            Value::String(crate::redact::global().redact(text)).to_string()
        } else {
            format!("<{} bytes>", text.len())
        };
        writeln!(self.file, "{now} {direction} {body}")?;
        self.file.flush()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::data_dir::test_support::TempDir;

    fn test_clock() -> String {
        "2026-12-11 10:00:00.0 +01:00:00".to_string()
    }

    fn r() -> Redactor {
        Redactor::new(Some("semola".into()), false)
    }

    /// The settings contributions are the single source of the settings' defaults
    /// (m1-settings-layering, A4); log.* is in src/app/contributions/workbench/settings.json.
    /// Rust's own log.* defaults and accepted levels must match it.
    #[test]
    fn log_settings_match_the_schema() {
        let schema: Value = serde_json::from_str(include_str!(
            "../../../../src/app/contributions/workbench/settings.json"
        ))
        .unwrap();
        let settings = &schema["settings"];
        let defaults = LogConfig::default();

        let capture = &settings[CAPTURE_SETTING];
        assert_eq!(capture["type"], "boolean");
        assert_eq!(capture["default"], Value::Bool(defaults.capture_content));

        let level = &settings[LEVEL_SETTING];
        assert_eq!(level["type"], "string");
        assert_eq!(
            parse_level(level["default"].as_str().unwrap()),
            Some(defaults.level)
        );
        let allowed: Vec<&str> = level["enum"]
            .as_array()
            .unwrap()
            .iter()
            .map(|v| v.as_str().unwrap())
            .collect();
        assert_eq!(allowed, ["error", "warn", "info", "debug", "trace"]);
        for name in &allowed {
            assert!(
                parse_level(name).is_some(),
                "{name} is not accepted by Rust"
            );
        }
        assert!(parse_level("loud").is_none());
    }

    fn fields(message: &str, name: &str) -> Value {
        let json = message.strip_prefix(name).expect("event name").trim();
        serde_json::from_str(json).expect("event fields")
    }

    #[test]
    fn content_small_text_is_logged_whole_and_redacted() {
        let text = "line 1\npassword=hunter2\n{\"apiKey\": \"abc\"}\n/home/semola/x";
        let m = content_message(
            &LogConfig::default(),
            &r(),
            ContentKind::File,
            "/home/semola/a.txt",
            text,
        );
        let f = fields(&m, "content");
        assert_eq!(f["kind"], "file");
        assert_eq!(f["source"], "/home/<user>/a.txt");
        assert_eq!(f["bytes"], text.len());
        assert_eq!(
            f["text"],
            "line 1\npassword=[REDACTED]\n{\"apiKey\": \"[REDACTED]\"}\n/home/<user>/x"
        );
        assert!(f.get("sha256").is_none() && f.get("truncated").is_none());
        assert!(!m.contains("hunter2") && !m.contains("abc"));
    }

    #[test]
    fn content_over_the_cap_keeps_1_mb_with_size_and_sha256() {
        let text = "a".repeat(MAX_CONTENT_BYTES + 1);
        let f = fields(
            &content_message(&LogConfig::default(), &r(), ContentKind::Edit, "buf", &text),
            "content",
        );
        assert_eq!(f["bytes"], MAX_CONTENT_BYTES + 1);
        assert_eq!(f["truncated"], true);
        assert_eq!(
            f["sha256"],
            "4a3f0c0c213adea174f9a3d4c13177315b588bdb2e9c1012d3d0bf0453ca0f6a"
        );
        assert_eq!(f["text"].as_str().unwrap().len(), MAX_CONTENT_BYTES);

        let exact = "a".repeat(MAX_CONTENT_BYTES);
        let f = fields(
            &content_message(
                &LogConfig::default(),
                &r(),
                ContentKind::Edit,
                "buf",
                &exact,
            ),
            "content",
        );
        assert!(
            f.get("truncated").is_none(),
            "exactly 1 MB is not truncated"
        );
    }

    #[test]
    fn content_truncation_respects_character_boundaries() {
        let text = "é".repeat(600_000); // 1_200_000 bytes, 2 bytes per character
        let f = fields(
            &content_message(
                &LogConfig::default(),
                &r(),
                ContentKind::Clipboard,
                "clipboard",
                &text,
            ),
            "content",
        );
        assert_eq!(
            f["sha256"],
            "888f8193e2abe8cc72be08fe956a2dbd00a001404f3b5c52576dfa6cef8f638f"
        );
        assert_eq!(f["text"].as_str().unwrap().len(), MAX_CONTENT_BYTES);
        assert_eq!(prefix("aé", 2), "a");
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
    }

    #[test]
    fn content_capture_off_logs_only_kind_source_and_size() {
        let off = LogConfig {
            capture_content: false,
            ..LogConfig::default()
        };
        let m = content_message(
            &off,
            &r(),
            ContentKind::Clipboard,
            "clipboard",
            "secret stuff",
        );
        assert_eq!(
            m,
            r#"content {"bytes":12,"captured":false,"kind":"clipboard","source":"clipboard"}"#
        );
        let e = env_message(
            &off,
            &r(),
            [("A".into(), "1".into()), ("B".into(), "2".into())],
        );
        assert_eq!(e, r#"env {"captured":false,"count":2}"#);
    }

    #[test]
    fn content_environment_is_sorted_and_redacted() {
        let vars: Vec<(OsString, OsString)> = [
            ("PATH", "/usr/bin:/home/semola/.cargo/bin"),
            ("GITHUB_TOKEN", "ghp_abcdefghijklmnopqrstuvwxyz0123"),
            ("USER", "semola"),
            ("LANG", "it_IT.UTF-8"),
            ("PWD", "/home/semola/p"),
        ]
        .iter()
        .map(|(n, v)| (n.into(), v.into()))
        .collect();
        assert_eq!(
            env_message(&LogConfig::default(), &r(), vars),
            r#"env {"vars":{"GITHUB_TOKEN":"[REDACTED]","LANG":"it_IT.UTF-8","PATH":"/usr/bin:/home/<user>/.cargo/bin","PWD":"/home/<user>/p","USER":"[REDACTED]"}}"#
        );
    }

    #[test]
    fn content_config_precedence_and_invalid_values() {
        assert_eq!(config_from(&json!({}), None, None), LogConfig::default());
        let s = json!({"log.captureContent": false, "log.level": "debug"});
        let c = config_from(&s, None, None);
        assert!(!c.capture_content);
        assert_eq!(c.level, log::LevelFilter::Debug);
        assert_eq!(
            config_from(&s, Some("warn"), None).level,
            log::LevelFilter::Warn
        );
        assert_eq!(
            config_from(&s, Some("warn"), Some("TRACE")).level,
            log::LevelFilter::Trace
        );

        let bad = config_from(
            &json!({"log.captureContent": "no", "log.level": 3}),
            Some("loud"),
            None,
        );
        assert!(bad.capture_content);
        assert_eq!(bad.level, log::LevelFilter::Info);
        assert_eq!(bad.warnings.len(), 3, "{:?}", bad.warnings);
        // A valid CLI level still wins over invalid ones.
        assert_eq!(
            config_from(&json!({}), Some("loud"), Some("error")).level,
            log::LevelFilter::Error
        );
    }

    #[test]
    fn content_cli_option_forms() {
        let args = |a: &[&str]| a.iter().map(OsString::from).collect::<Vec<_>>();
        assert_eq!(
            cli_option(args(&["app", "--log-level", "debug"]), LEVEL_CLI_OPTION).as_deref(),
            Some("debug")
        );
        assert_eq!(
            cli_option(args(&["app", "--log-level=warn"]), LEVEL_CLI_OPTION).as_deref(),
            Some("warn")
        );
        assert_eq!(
            cli_option(args(&["--log-level=warn"]), LEVEL_CLI_OPTION),
            None,
            "program name skipped"
        );
        assert_eq!(
            cli_option(args(&["app", "--log-levelx=1"]), LEVEL_CLI_OPTION),
            None
        );
        assert_eq!(cli_option(args(&["app"]), LEVEL_CLI_OPTION), None);
    }

    #[test]
    fn content_kinds_deserialize_from_the_front_end() {
        let kinds: Vec<ContentKind> =
            serde_json::from_str(r#"["file","edit","clipboard","env","settings"]"#).unwrap();
        assert_eq!(
            kinds.iter().map(|k| k.as_str()).collect::<Vec<_>>(),
            ["file", "edit", "clipboard", "env", "settings"]
        );
        assert!(serde_json::from_str::<ContentKind>(r#""terminal""#).is_err());
    }

    #[test]
    fn content_terminal_log_hides_passwords_and_redacts() {
        let tmp = TempDir::new("content-terminal");
        let logs = tmp.path().join("logs");
        let mut t = TerminalLog::create(&logs, "6b142a93-1a2b", "t1", true, test_clock).unwrap();
        assert_eq!(t.path(), logs.join("terminal").join("6b142a93-1a2b-t1.log"));
        t.output("$ ").unwrap();
        t.input("echo $GITHUB_TOKEN\r").unwrap();
        t.output("ghp_abcdefghijklmnopqrstuvwxyz0123\r\n$ ")
            .unwrap();
        t.input("sudo ls\r").unwrap();
        // The redactor masks the account running the tests, whatever its name.
        let user = ["USER", "USERNAME", "LOGNAME"]
            .iter()
            .find_map(|k| std::env::var(k).ok().filter(|v| !v.is_empty()))
            .expect("an account name in USER, USERNAME or LOGNAME");
        t.output(&format!("[sudo] password for {user}: ")).unwrap();
        for c in "hunter2\r".chars() {
            t.input(&c.to_string()).unwrap();
        }
        let text = fs::read_to_string(t.path()).unwrap();
        let lines: Vec<&str> = text.lines().collect();
        let bodies: Vec<&str> = lines
            .iter()
            .map(|l| {
                l.split_once(" IN ")
                    .or_else(|| l.split_once(" OUT "))
                    .unwrap()
                    .1
            })
            .collect();
        assert_eq!(
            bodies,
            [
                r#""$ ""#,
                r#""echo $GITHUB_TOKEN\r""#,
                r#""[REDACTED]\r\n$ ""#,
                r#""sudo ls\r""#,
                r#""[sudo] password for <user>: ""#,
                r#""[REDACTED]\r""#,
            ],
            "{text}"
        );
        assert!(
            lines[1].contains(" IN ") && lines[2].contains(" OUT ") && lines[5].contains(" IN ")
        );
        assert!(!text.contains("hunter2") && !text.contains("ghp_"));
    }

    #[test]
    fn content_terminal_log_off_and_unsafe_names() {
        let tmp = TempDir::new("content-terminal-off");
        let mut t = TerminalLog::create(tmp.path(), "l", "t", false, test_clock).unwrap();
        t.output("secret output").unwrap();
        let text = fs::read_to_string(t.path()).unwrap();
        assert!(text.trim_end().ends_with("OUT <13 bytes>"), "{text}");
        for bad in ["", "../x", "a/b", "a b"] {
            assert!(
                TerminalLog::create(tmp.path(), "l", bad, true, test_clock).is_err(),
                "{bad}"
            );
        }
        assert!(TerminalLog::create(tmp.path(), "..", "t", true, test_clock).is_err());
    }
}
