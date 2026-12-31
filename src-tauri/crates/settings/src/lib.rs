//! Settings files in the data directory: read, and atomic write.
//!
//! Only file names in [`ALLOWED_FILES`] can be read or written, so a caller can never reach a
//! path outside the data directory. A missing file reads as `{}`.
//!
//! The user's color themes (m1-themes, THINK decision 6): the `.json` files of `<data>/themes`,
//! read-only, one level, bounded in count and size ([`list_user_themes`]).

use semola_core::fsutil::atomic_write;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::jsonc::strip_jsonc;
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

pub mod palettes;
pub mod session;
pub mod state;
pub mod window;
pub use palettes::{
    delete_syntax_palette, list_syntax_palettes, write_syntax_palette, PaletteFile,
    PaletteFileError, SyntaxPalettes,
};

pub use session::{read_session, write_session};
pub use state::{read_workspace_state, write_workspace_state, WorkspaceState};

/// Settings files the front end may read and write: the user's settings, and the language
/// detection's memory of the user's corrections (m1-language-registry, THINK decision 7), and
/// the files the user asked never to get a save-format suggestion for (m1-suggest-save-format,
/// THINK decision 5).
pub const ALLOWED_FILES: &[&str] = &[
    "settings.json",
    "language-learning.json",
    "save-format.json",
];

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

/// The folder of the user's themes, inside the data directory.
pub const THEMES_DIR: &str = "themes";
/// At most this many theme files are read (by name order); the others are counted as skipped.
pub const MAX_THEMES: usize = 100;
/// A theme file larger than this is not read.
pub const MAX_THEME_BYTES: u64 = 1024 * 1024;

/// A user theme file as read: its file name and its JSON object.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize))]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct UserTheme {
    pub file: String,
    #[cfg_attr(feature = "bindings", ts(type = "Record<string, unknown>"))]
    pub json: Value,
}

/// A user theme file that could not be used, and why (no content).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize))]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct UserThemeError {
    pub file: String,
    pub error: String,
}

/// The user's themes: those read, those refused, and how many were beyond [`MAX_THEMES`].
#[derive(Debug, Clone, PartialEq, Default, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize))]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct UserThemes {
    pub themes: Vec<UserTheme>,
    pub errors: Vec<UserThemeError>,
    pub skipped: u32,
}

/// Reads the `.json` files of `<data>/themes` (not its subfolders, not links), sorted by name:
/// JSON with comments, each an object of at most [`MAX_THEME_BYTES`]. A missing folder has no
/// themes. Nothing is written.
pub fn list_user_themes(data_dir: &Path) -> Result<UserThemes, IpcError> {
    let found = read_json_folder(&data_dir.join(THEMES_DIR), MAX_THEMES, MAX_THEME_BYTES)?;
    Ok(UserThemes {
        themes: found
            .files
            .into_iter()
            .map(|(file, json)| UserTheme { file, json })
            .collect(),
        errors: found
            .errors
            .into_iter()
            .map(|(file, error)| UserThemeError { file, error })
            .collect(),
        skipped: found.skipped,
    })
}

/// The `.json` files of a folder, read as JSON objects (comments allowed), with per-file errors.
pub(crate) struct JsonFolder {
    pub files: Vec<(String, Value)>,
    pub errors: Vec<(String, String)>,
    pub skipped: u32,
}

/// Reads the `.json` files of `dir` (not its subfolders, not links), sorted by name, at most
/// `max_files` of at most `max_bytes` each; a missing folder is empty. Nothing is written.
pub(crate) fn read_json_folder(
    dir: &Path,
    max_files: usize,
    max_bytes: u64,
) -> Result<JsonFolder, IpcError> {
    let mut out = JsonFolder {
        files: Vec::new(),
        errors: Vec::new(),
        skipped: 0,
    };
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(out),
        Err(e) => return Err(IpcError::from_io(&e, dir)),
    };
    let mut files: Vec<(String, PathBuf, u64)> = entries
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let meta = fs::symlink_metadata(entry.path()).ok()?;
            let name = entry.file_name().to_str()?.to_owned();
            let json = name.to_ascii_lowercase().ends_with(".json");
            (meta.is_file() && json).then(|| (name, entry.path(), meta.len()))
        })
        .collect();
    files.sort_by(|a, b| a.0.cmp(&b.0));
    out.skipped = files.len().saturating_sub(max_files) as u32;
    for (file, path, size) in files.into_iter().take(max_files) {
        if size > max_bytes {
            out.errors.push((file, "too large".into()));
            continue;
        }
        let text = match fs::read_to_string(&path) {
            Ok(text) => text,
            Err(e) => {
                out.errors.push((file, format!("unreadable: {}", e.kind())));
                continue;
            }
        };
        match serde_json::from_str::<Value>(&strip_jsonc(&text)) {
            Ok(json @ Value::Object(_)) => out.files.push((file, json)),
            Ok(_) => out.errors.push((file, "not an object".into())),
            Err(e) => out
                .errors
                .push((file, format!("invalid JSON at line {}", e.line()))),
        }
    }
    Ok(out)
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
    fn settings_save_format_file_is_allowed() {
        let tmp = TempDir::new("settings-save-format");
        let file = "save-format.json";
        assert_eq!(read_settings(tmp.path(), file).unwrap(), json!({}));
        let never = json!({"version": 1, "never": ["/w/data"]});
        write_settings(tmp.path(), file, &never).unwrap();
        assert_eq!(read_settings(tmp.path(), file).unwrap(), never);
        for name in ["../save-format.json", "Save-Format.json", "save-format"] {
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

    #[test]
    fn themes_missing_folder_has_none() {
        let tmp = TempDir::new("themes-missing");
        assert_eq!(list_user_themes(tmp.path()).unwrap(), UserThemes::default());
        assert!(entries(tmp.path()).is_empty());
    }

    #[test]
    fn themes_reads_json_with_comments_sorted_and_reports_bad_files() {
        let tmp = TempDir::new("themes-read");
        let dir = tmp.path().join(THEMES_DIR);
        fs::create_dir_all(dir.join("nested")).unwrap();
        fs::write(dir.join("b-dark.json"), "{ // mine\n \"type\": \"dark\", }").unwrap();
        fs::write(dir.join("a-light.JSON"), r#"{"type": "light"}"#).unwrap();
        fs::write(dir.join("broken.json"), "{ \"type\": ").unwrap();
        fs::write(dir.join("list.json"), "[1, 2]").unwrap();
        fs::write(dir.join("notes.txt"), "not a theme").unwrap();
        fs::write(dir.join("nested/c.json"), "{}").unwrap();
        fs::write(
            dir.join("huge.json"),
            vec![b' '; (MAX_THEME_BYTES + 1) as usize],
        )
        .unwrap();
        let found = list_user_themes(tmp.path()).unwrap();
        assert_eq!(
            found
                .themes
                .iter()
                .map(|t| t.file.as_str())
                .collect::<Vec<_>>(),
            ["a-light.JSON", "b-dark.json"]
        );
        assert_eq!(found.themes[1].json, json!({"type": "dark"}));
        assert_eq!(
            found.errors,
            vec![
                UserThemeError {
                    file: "broken.json".into(),
                    error: "invalid JSON at line 1".into()
                },
                UserThemeError {
                    file: "huge.json".into(),
                    error: "too large".into()
                },
                UserThemeError {
                    file: "list.json".into(),
                    error: "not an object".into()
                },
            ]
        );
        assert_eq!(found.skipped, 0);
    }

    #[test]
    fn themes_beyond_the_limit_are_counted_not_read() {
        let tmp = TempDir::new("themes-limit");
        let dir = tmp.path().join(THEMES_DIR);
        fs::create_dir_all(&dir).unwrap();
        for i in 0..MAX_THEMES + 3 {
            fs::write(dir.join(format!("t{i:03}.json")), "{}").unwrap();
        }
        let found = list_user_themes(tmp.path()).unwrap();
        assert_eq!(found.themes.len(), MAX_THEMES);
        assert_eq!(found.skipped, 3);
        assert_eq!(found.themes[0].file, "t000.json");
    }

    #[cfg(unix)]
    #[test]
    fn themes_links_are_not_followed() {
        let tmp = TempDir::new("themes-link");
        let dir = tmp.path().join(THEMES_DIR);
        fs::create_dir_all(&dir).unwrap();
        fs::write(tmp.path().join("outside.json"), "{}").unwrap();
        std::os::unix::fs::symlink(tmp.path().join("outside.json"), dir.join("link.json")).unwrap();
        assert_eq!(list_user_themes(tmp.path()).unwrap(), UserThemes::default());
    }
}
