//! Activity log (docs/ROADMAP.md D13): one file per launch in `<data>/logs/`, written through
//! `tauri-plugin-log` with a `Folder` target, never the OS log directory.

use crate::redact::{self, Redactor};
use serde_json::{json, Value};
use std::any::Any;
use std::fmt::Display;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::plugin::TauriPlugin;
use tauri::Runtime;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};

/// Folder of the log files inside the data directory.
pub const LOG_DIR_NAME: &str = "logs";
/// Size after which a session continues in a new file (the old one is kept).
pub const MAX_FILE_SIZE: u128 = 50 * 1024 * 1024;
/// `log` target of the app's own events.
pub const EVENT_TARGET: &str = "semola";

/// Identity and location of the current launch's log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    /// `<start seconds>-<pid>`, both in hex.
    pub id: String,
    /// File name without extension: `semola-<YYYYMMDD-HHMMSS UTC>-<id>`.
    pub file_stem: String,
    /// `<data>/logs`.
    pub dir: PathBuf,
}

impl Session {
    pub fn new(data_dir: &Path, start: SystemTime, pid: u32) -> Self {
        let secs = unix_seconds(start);
        let id = format!("{secs:x}-{pid:x}");
        Session {
            file_stem: format!("semola-{}-{id}", utc_stamp(secs)),
            id,
            dir: log_dir(data_dir),
        }
    }

    /// Path of the first file of this session.
    pub fn file_path(&self) -> PathBuf {
        self.dir.join(format!("{}.log", self.file_stem))
    }
}

/// `<data>/logs`.
pub fn log_dir(data_dir: &Path) -> PathBuf {
    data_dir.join(LOG_DIR_NAME)
}

fn unix_seconds(t: SystemTime) -> i64 {
    match t.duration_since(UNIX_EPOCH) {
        Ok(d) => d.as_secs() as i64,
        Err(e) => -(e.duration().as_secs() as i64),
    }
}

/// Civil date from days since 1970-01-01 (H. Hinnant's algorithm), proleptic Gregorian.
fn civil_from_days(days: i64) -> (i64, u32, u32) {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let month = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let year = yoe + era * 400 + i64::from(month <= 2);
    (year, month, day)
}

/// `YYYYMMDD-HHMMSS` in UTC; sortable, and free of characters invalid in file names.
pub fn utc_stamp(unix_secs: i64) -> String {
    let (y, mo, d) = civil_from_days(unix_secs.div_euclid(86_400));
    let s = unix_secs.rem_euclid(86_400);
    format!(
        "{y:04}{mo:02}{d:02}-{:02}{:02}{:02}",
        s / 3600,
        s / 60 % 60,
        s % 60
    )
}

/// Message of an event: its name, then its fields as one JSON object when there are any.
pub fn event(name: &str, fields: &Value) -> String {
    match fields {
        Value::Null => name.to_string(),
        Value::Object(map) if map.is_empty() => name.to_string(),
        _ => format!("{name} {fields}"),
    }
}

/// Writes an app event at info level.
pub fn log_event(name: &str, fields: Value) {
    log::info!(target: EVENT_TARGET, "{}", event(name, &fields));
}

/// One line of the log file: `<local time> <LEVEL> [<target>] <message>`.
pub fn format_line(
    time: impl Display,
    level: log::Level,
    target: &str,
    message: impl Display,
) -> String {
    format!("{time} {level:<5} [{target}] {message}")
}

/// The line written for one record: the message is redacted, whatever its origin (Rust or
/// the front end through the plugin's `log` command). Time, level and target are not.
pub fn format_record(
    time: impl Display,
    level: log::Level,
    target: &str,
    message: &str,
    redactor: &Redactor,
) -> String {
    format_line(time, level, target, redactor.redact(message))
}

/// Log plugin for `session`: a single `Folder` target, local time, new file after 50 MB,
/// records below `level` dropped.
pub fn plugin<R: Runtime>(session: &Session, level: log::LevelFilter) -> TauriPlugin<R> {
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .target(Target::new(TargetKind::Folder {
            path: session.dir.clone(),
            file_name: Some(session.file_stem.clone()),
        }))
        .max_file_size(MAX_FILE_SIZE)
        .rotation_strategy(RotationStrategy::KeepAll)
        .timezone_strategy(TimezoneStrategy::UseLocal)
        .level(level)
        .format(|out, message, record| {
            let now = TimezoneStrategy::UseLocal.get_now();
            out.finish(format_args!(
                "{}",
                format_record(
                    now,
                    record.level(),
                    record.target(),
                    &message.to_string(),
                    redact::global()
                )
            ))
        })
        .build()
}

/// Text of a panic payload.
pub fn panic_message(payload: &(dyn Any + Send)) -> String {
    if let Some(s) = payload.downcast_ref::<&str>() {
        (*s).to_string()
    } else if let Some(s) = payload.downcast_ref::<String>() {
        s.clone()
    } else {
        "<non-string panic payload>".to_string()
    }
}

/// Logs every panic as a `panic` event, flushes, then runs the previous hook.
pub fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let fields = json!({
            "message": panic_message(info.payload()),
            "location": info.location().map(|l| format!("{}:{}", l.file(), l.line())),
            "thread": std::thread::current().name(),
        });
        log::error!(target: EVENT_TARGET, "{}", event("panic", &fields));
        log::logger().flush();
        previous(info);
    }));
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn at(secs: u64) -> SystemTime {
        UNIX_EPOCH + Duration::from_secs(secs)
    }

    #[test]
    fn logging_utc_stamp_formats_known_instants() {
        for (secs, expected) in [
            (0, "19700101-000000"),
            (951_782_400, "20000229-000000"),
            (1_709_168_461, "20240229-010101"),
            (1_796_483_731, "20261205-151531"),
            (4_102_444_799, "20991231-235959"),
        ] {
            assert_eq!(utc_stamp(secs), expected, "{secs}");
        }
        assert_eq!(utc_stamp(-1), "19691231-235959");
    }

    #[test]
    fn logging_session_has_one_file_per_launch_inside_the_data_dir() {
        let data = Path::new("/opt/semola/data");
        let s = Session::new(data, at(1_796_483_731), 0x1a2b);
        assert_eq!(s.id, "6b142a93-1a2b");
        assert_eq!(s.file_stem, "semola-20261205-151531-6b142a93-1a2b");
        assert_eq!(s.dir, Path::new("/opt/semola/data/logs"));
        assert_eq!(
            s.file_path(),
            Path::new("/opt/semola/data/logs/semola-20261205-151531-6b142a93-1a2b.log")
        );
        // Another pid or another second gives another file.
        assert_ne!(
            Session::new(data, at(1_796_483_731), 0x1a2c).file_stem,
            s.file_stem
        );
        assert_ne!(
            Session::new(data, at(1_796_483_732), 0x1a2b).file_stem,
            s.file_stem
        );
    }

    #[test]
    fn logging_events_are_a_name_and_a_json_object() {
        assert_eq!(event("app.exit", &json!({})), "app.exit");
        assert_eq!(event("app.exit", &Value::Null), "app.exit");
        assert_eq!(
            event("app.start", &json!({"version": "0.0.0", "portable": true})),
            r#"app.start {"portable":true,"version":"0.0.0"}"#
        );
    }

    #[test]
    fn logging_line_format() {
        assert_eq!(
            format_line(
                "2026-12-05 16:15:31 +01:00:00",
                log::Level::Info,
                "semola",
                "app.exit"
            ),
            "2026-12-05 16:15:31 +01:00:00 INFO  [semola] app.exit"
        );
        assert_eq!(
            format_line("t", log::Level::Error, "semola", "panic {}"),
            "t ERROR [semola] panic {}"
        );
    }

    #[test]
    fn logging_every_record_is_redacted_but_not_its_target() {
        let r = Redactor::new(Some("semola".into()), false);
        assert_eq!(
            format_record(
                "t",
                log::Level::Info,
                "semola",
                r#"env {"GITHUB_TOKEN":"ghp_abcdefghijklmnopqrstuvwxyz0123","HOME":"/home/semola"}"#,
                &r
            ),
            r#"t INFO  [semola] env {"GITHUB_TOKEN":"[REDACTED]","HOME":"/home/<user>"}"#
        );
        assert_eq!(
            format_record(
                "t",
                log::Level::Warn,
                "webview",
                "login with password=hunter2",
                &r
            ),
            "t WARN  [webview] login with password=[REDACTED]"
        );
    }

    #[test]
    fn logging_panic_message_reads_str_and_string_payloads() {
        assert_eq!(panic_message(&"boom"), "boom");
        assert_eq!(panic_message(&String::from("bang")), "bang");
        assert_eq!(panic_message(&42_u8), "<non-string panic payload>");
    }
}
