//! Log access for the UI (m1-log-access, THINK decision 1): where the logs are, which file this
//! launch writes, and the settings in effect for this run. Opening the folder goes through
//! `tauri-plugin-opener`'s Rust API only, on `<data>/logs`; the web page has no opener permission.
use std::path::{Path, PathBuf};

use serde::Serialize;

use semola_core::content::LogConfig;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::logging;

/// Payload of `get_log_info`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct LogInfo {
    /// `<data>/logs`.
    pub folder: String,
    /// The file this launch writes; None when the activity log could not start.
    pub file: Option<String>,
    /// Level in effect for this run (`error`, `warn`, `info`, `debug`, `trace` or `off`).
    pub level: String,
    /// Whether content capture is on for this run (the setting applies at the next start).
    pub capture_content: bool,
}

pub fn log_info(data_dir: &Path, file: Option<&Path>, config: &LogConfig) -> LogInfo {
    LogInfo {
        folder: logs_folder(data_dir).display().to_string(),
        file: file.map(|f| f.display().to_string()),
        level: config.level.to_string().to_lowercase(),
        capture_content: config.capture_content,
    }
}

/// The only folder `open_logs_folder` opens.
pub fn logs_folder(data_dir: &Path) -> PathBuf {
    logging::log_dir(data_dir)
}

/// Checks that the folder exists, then opens it with `open`; errors become IPC errors.
pub fn open_folder(
    data_dir: &Path,
    open: impl FnOnce(&Path) -> Result<(), String>,
) -> Result<PathBuf, IpcError> {
    let folder = logs_folder(data_dir);
    if !folder.is_dir() {
        return Err(
            IpcError::new(IpcErrorCode::NotFound, "the logs folder does not exist")
                .with_path(&folder),
        );
    }
    open(&folder).map_err(|e| IpcError::new(IpcErrorCode::Io, e).with_path(&folder))?;
    Ok(folder)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("semola-log-access-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn log_info_serializes_the_ipc_contract_in_camel_case() {
        let config = LogConfig {
            capture_content: false,
            level: log::LevelFilter::Warn,
            warnings: vec![],
        };
        let info = log_info(
            Path::new("/data"),
            Some(Path::new("/data/logs/semola-1.log")),
            &config,
        );
        let json = serde_json::to_value(&info).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "folder": logs_folder(Path::new("/data")).display().to_string(),
                "file": "/data/logs/semola-1.log",
                "level": "warn",
                "captureContent": false,
            })
        );
        let none = log_info(Path::new("/data"), None, &LogConfig::default());
        assert_eq!(none.file, None);
        assert_eq!(none.level, "info");
        assert!(none.capture_content);
    }

    #[test]
    fn logs_folder_is_inside_the_data_dir() {
        let data = Path::new("/opt/semola/data");
        let folder = logs_folder(data);
        assert_eq!(folder, data.join("logs"));
        assert!(folder.starts_with(data));
    }

    #[test]
    fn open_folder_opens_only_the_logs_folder() {
        let data = temp_dir("open");
        std::fs::create_dir_all(data.join("logs")).unwrap();
        let opened = RefCell::new(Vec::new());
        let folder = open_folder(&data, |p| {
            opened.borrow_mut().push(p.to_path_buf());
            Ok(())
        })
        .unwrap();
        assert_eq!(folder, data.join("logs"));
        assert_eq!(*opened.borrow(), vec![data.join("logs")]);
        std::fs::remove_dir_all(&data).unwrap();
    }

    #[test]
    fn open_folder_reports_a_missing_folder_and_opener_errors() {
        let data = temp_dir("errors");
        let called = RefCell::new(false);
        let missing = open_folder(&data, |_| {
            *called.borrow_mut() = true;
            Ok(())
        })
        .unwrap_err();
        assert_eq!(missing.code, IpcErrorCode::NotFound);
        assert!(!*called.borrow());
        std::fs::create_dir_all(data.join("logs")).unwrap();
        let failed = open_folder(&data, |_| Err("no file manager".into())).unwrap_err();
        assert_eq!(failed.code, IpcErrorCode::Io);
        assert_eq!(failed.message, "no file manager");
        std::fs::remove_dir_all(&data).unwrap();
    }

    /// The web page gets no opener (or other new) permission: the folder is opened from Rust only.
    #[test]
    fn capabilities_grant_only_core_and_log() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../capabilities/default.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!(["main"]));
        assert_eq!(
            capability["permissions"],
            serde_json::json!(["core:default", "log:default"])
        );
        let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let files: Vec<_> = std::fs::read_dir(folder)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files, vec!["default.json".to_string()]);
    }
}
