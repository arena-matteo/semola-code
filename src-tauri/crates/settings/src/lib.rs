//! Settings files in the data directory: read, and atomic write.
//!
//! Only file names in [`ALLOWED_FILES`] can be read or written, so a caller can never reach a
//! path outside the data directory. A missing file reads as `{}`.

use semola_core::fsutil::atomic_write;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use serde_json::Value;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

/// Settings files the front end may read and write: the user's settings, and the language
/// detection's memory of the user's corrections (m1-language-registry, THINK decision 7).
pub const ALLOWED_FILES: &[&str] = &["settings.json", "language-learning.json"];

/// Path of an allowed settings file inside `data_dir`, or `OutOfScope`.
pub fn settings_path(data_dir: &Path, file: &str) -> Result<PathBuf, IpcError> {
    if ALLOWED_FILES.contains(&file) {
        Ok(data_dir.join(file))
    } else {
        Err(IpcError::new(
            IpcErrorCode::OutOfScope,
            format!("'{file}' is not a settings file"),
        ))
    }
}

/// Reads a settings file; a missing file reads as an empty object and is not created.
pub fn read_settings(data_dir: &Path, file: &str) -> Result<Value, IpcError> {
    let path = settings_path(data_dir, file)?;
    let text = match fs::read_to_string(&path) {
        Ok(text) => text,
        Err(e) if e.kind() == io::ErrorKind::NotFound => {
            return Ok(Value::Object(Default::default()))
        }
        Err(e) => return Err(IpcError::from_io(&e, &path)),
    };
    serde_json::from_str(&text)
        .map_err(|e| IpcError::new(IpcErrorCode::Io, format!("invalid JSON: {e}")).with_path(&path))
}

/// Writes a settings file atomically, as pretty JSON ending with a newline.
pub fn write_settings(data_dir: &Path, file: &str, json: &Value) -> Result<(), IpcError> {
    let path = settings_path(data_dir, file)?;
    let mut text = serde_json::to_string_pretty(json)
        .map_err(|e| IpcError::new(IpcErrorCode::Internal, e.to_string()))?;
    text.push('\n');
    atomic_write(&path, text.as_bytes()).map_err(|e| IpcError::from_io(&e, &path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;
    use serde_json::json;

    fn entries(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = fs::read_dir(dir)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    #[test]
    fn settings_missing_file_reads_as_empty_object_without_creating_it() {
        let tmp = TempDir::new("settings-missing");
        assert_eq!(
            read_settings(tmp.path(), "settings.json").unwrap(),
            json!({})
        );
        assert!(entries(tmp.path()).is_empty());
    }

    #[test]
    fn settings_round_trip_and_overwrite_leave_only_the_target_file() {
        let tmp = TempDir::new("settings-roundtrip");
        let first = json!({"editor.fontSize": 14, "ui.language": "it"});
        write_settings(tmp.path(), "settings.json", &first).unwrap();
        assert_eq!(read_settings(tmp.path(), "settings.json").unwrap(), first);

        let second = json!({"editor.fontSize": 16});
        write_settings(tmp.path(), "settings.json", &second).unwrap();
        assert_eq!(read_settings(tmp.path(), "settings.json").unwrap(), second);

        assert_eq!(entries(tmp.path()), vec!["settings.json"]);
        let text = fs::read_to_string(tmp.path().join("settings.json")).unwrap();
        assert!(text.ends_with("}\n") && text.contains("\n  \"editor.fontSize\": 16"));
    }

    #[test]
    fn settings_invalid_json_is_an_error_and_the_file_is_untouched() {
        let tmp = TempDir::new("settings-invalid");
        let path = tmp.path().join("settings.json");
        fs::write(&path, "{ not json").unwrap();
        let err = read_settings(tmp.path(), "settings.json").unwrap_err();
        assert_eq!(err.code, IpcErrorCode::Io);
        assert!(err.message.starts_with("invalid JSON"));
        assert_eq!(
            err.path.as_deref(),
            Some(path.display().to_string().as_str())
        );
        assert_eq!(fs::read_to_string(&path).unwrap(), "{ not json");
    }

    #[test]
    fn settings_names_outside_the_allowlist_are_out_of_scope() {
        let tmp = TempDir::new("settings-scope");
        for name in [
            "../settings.json",
            "/etc/passwd",
            "keybindings.json",
            "settings.json/../x",
            "",
            "SETTINGS.JSON",
        ] {
            let read = read_settings(tmp.path(), name).unwrap_err();
            let write = write_settings(tmp.path(), name, &json!({})).unwrap_err();
            assert_eq!(read.code, IpcErrorCode::OutOfScope, "{name}");
            assert_eq!(write.code, IpcErrorCode::OutOfScope, "{name}");
        }
        assert!(entries(tmp.path()).is_empty());
    }

    #[test]
    fn settings_language_learning_file_is_allowed_beside_settings() {
        let tmp = TempDir::new("settings-learning");
        let file = "language-learning.json";
        assert_eq!(read_settings(tmp.path(), file).unwrap(), json!({}));
        let memory = json!({"version": 1, "choices": {"ext:.h": {"cpp": 1}}});
        write_settings(tmp.path(), file, &memory).unwrap();
        assert_eq!(read_settings(tmp.path(), file).unwrap(), memory);
        assert_eq!(
            read_settings(tmp.path(), "settings.json").unwrap(),
            json!({})
        );
        assert_eq!(entries(tmp.path()), vec![file]);
        for name in [
            "../language-learning.json",
            "Language-Learning.json",
            "language-learning",
        ] {
            let err = read_settings(tmp.path(), name).unwrap_err();
            assert_eq!(err.code, IpcErrorCode::OutOfScope, "{name}");
        }
    }

    #[test]
    fn settings_failed_atomic_write_removes_the_temp_file() {
        let tmp = TempDir::new("settings-failed");
        // A directory where the target file should be makes the final rename fail.
        fs::create_dir(tmp.path().join("settings.json")).unwrap();
        fs::write(tmp.path().join("settings.json").join("keep"), b"x").unwrap();
        let err = write_settings(tmp.path(), "settings.json", &json!({"a": 1})).unwrap_err();
        assert_ne!(err.code, IpcErrorCode::OutOfScope);
        assert_eq!(entries(tmp.path()), vec!["settings.json"]);
    }

    #[test]
    fn settings_write_into_a_missing_data_dir_fails_cleanly() {
        let tmp = TempDir::new("settings-nodir");
        let missing = tmp.path().join("absent");
        let err = write_settings(&missing, "settings.json", &json!({})).unwrap_err();
        assert_eq!(err.code, IpcErrorCode::NotFound);
        assert!(!missing.exists());
    }
}
