//! The `tauri-plugin-log` plugin of the activity log (gateway layer: it builds a Tauri plugin;
//! the log format and events live in `semola_core::logging`).

use semola_core::{logging, redact};
use tauri::plugin::TauriPlugin;
use tauri::Runtime;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};

/// Log plugin for `session`: a single `Folder` target, local time, new file after 50 MB,
/// records below `level` dropped.
pub fn plugin<R: Runtime>(session: &logging::Session, level: log::LevelFilter) -> TauriPlugin<R> {
    tauri_plugin_log::Builder::new()
        .clear_targets()
        .target(Target::new(TargetKind::Folder {
            path: session.dir.clone(),
            file_name: Some(session.file_stem.clone()),
        }))
        .max_file_size(logging::MAX_FILE_SIZE)
        .rotation_strategy(RotationStrategy::KeepAll)
        .timezone_strategy(TimezoneStrategy::UseLocal)
        .level(level)
        .format(|out, message, record| {
            let now = TimezoneStrategy::UseLocal.get_now();
            out.finish(format_args!(
                "{}",
                logging::format_record(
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

/// The local time as the log writes it, for logs the app writes itself (the terminal log).
pub fn local_now() -> String {
    TimezoneStrategy::UseLocal.get_now().to_string()
}
