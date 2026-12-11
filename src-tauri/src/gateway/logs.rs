//! The activity log seen from the front end: its folder, and content events.

use crate::log_access;
use semola_core::ipc_error::IpcError;
use semola_core::{content, logging, Session};
use tauri::State;

/// Where the logs are, this launch's file and the log settings in effect (m1-log-access).
#[tauri::command]
pub fn get_log_info(state: State<'_, Session>) -> log_access::LogInfo {
    log_access::log_info(&state.data_dir.path, state.log_file.as_deref(), &state.log)
}

/// Opens `<data>/logs` in the OS file manager (no arguments: the path is fixed here).
#[tauri::command]
pub fn open_logs_folder<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: State<'_, Session>,
) -> Result<(), IpcError> {
    use tauri_plugin_opener::OpenerExt;
    let result = log_access::open_folder(&state.data_dir.path, |folder| {
        app.opener()
            .open_path(folder.display().to_string(), None::<&str>)
            .map_err(|e| e.to_string())
    });
    match &result {
        Ok(_) => logging::log_event("log.openFolder", serde_json::json!({ "outcome": "opened" })),
        Err(e) => logging::log_event(
            "log.openFolder",
            serde_json::json!({ "outcome": "failed", "code": e.code, "message": e.message }),
        ),
    }
    result.map(|_| ())
}

/// Content captured by the front end (file text, edits, clipboard); redacted and capped here.
#[tauri::command]
pub fn log_content(
    state: State<'_, Session>,
    kind: content::ContentKind,
    source: String,
    text: String,
) {
    content::log_content(&state.log, kind, &source, &text);
}
