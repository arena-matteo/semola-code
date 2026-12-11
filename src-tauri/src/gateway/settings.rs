//! Settings files (`read_settings`, `write_settings`).

use crate::settings;
use semola_core::ipc_error::IpcError;
use semola_core::{content, logging, Session};
use serde_json::Value;
use tauri::State;

/// Logs the outcome of a settings command, and the content on success.
pub(crate) fn log_settings_event(
    state: &Session,
    name: &str,
    file: &str,
    result: Result<&Value, &IpcError>,
) {
    match result {
        Ok(json) => {
            logging::log_event(name, serde_json::json!({ "file": file }));
            let text = serde_json::to_string_pretty(json).unwrap_or_default();
            content::log_content(&state.log, content::ContentKind::Settings, file, &text);
        }
        Err(e) => log::warn!(
            target: logging::EVENT_TARGET,
            "{}",
            logging::event(name, &serde_json::json!({ "file": file, "error": e }))
        ),
    }
}

#[tauri::command]
pub fn read_settings(state: State<'_, Session>, file: String) -> Result<Value, IpcError> {
    let result = settings::read_settings(&state.data_dir.path, &file);
    log_settings_event(&state, "settings.read", &file, result.as_ref());
    result
}

#[tauri::command]
pub fn write_settings(
    state: State<'_, Session>,
    file: String,
    json: Value,
) -> Result<(), IpcError> {
    let result = settings::write_settings(&state.data_dir.path, &file, &json);
    log_settings_event(
        &state,
        "settings.write",
        &file,
        result.as_ref().map(|_| &json),
    );
    result
}
