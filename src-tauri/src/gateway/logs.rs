//! The activity log seen from the front end: its folder, and content events.

use semola_core::ipc_error::IpcError;
use semola_core::{content, logging, Session};
use tauri::State;

/// Where the logs are, this launch's file and the log settings in effect (m1-log-access).
#[tauri::command]
pub fn get_log_info(state: State<'_, Session>) -> semola_logs::access::LogInfo {
    semola_logs::access::log_info(&state.data_dir.path, state.log_file.as_deref(), &state.log)
}

/// Opens `<data>/logs` in the OS file manager (no arguments: the path is fixed here).
#[tauri::command]
pub fn open_logs_folder<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: State<'_, Session>,
) -> Result<(), IpcError> {
    use tauri_plugin_opener::OpenerExt;
    let result = semola_logs::access::open_folder(&state.data_dir.path, |folder| {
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

#[cfg(test)]
mod tests {
    use std::path::Path;

    /// The web page gets no opener (or other new) permission: the folder is opened from Rust only.
    #[test]
    fn capabilities_grant_only_what_the_page_uses() {
        let capability: serde_json::Value =
            serde_json::from_str(include_str!("../../capabilities/default.json")).unwrap();
        assert_eq!(capability["windows"], serde_json::json!(["main"]));
        // Events, the log and the window controls of the app's own title bar (m1-title-bar, THINK
        // decisions 5, 13): no group of permissions (m1-page-limits).
        assert_eq!(
            capability["permissions"],
            serde_json::json!([
                "core:event:allow-listen",
                "core:event:allow-unlisten",
                "log:default",
                "core:window:allow-is-maximized",
                "core:window:allow-is-decorated",
                "core:window:allow-start-dragging",
                "core:window:allow-internal-toggle-maximize",
                "core:window:allow-minimize",
                "core:window:allow-toggle-maximize",
                "core:window:allow-close"
            ])
        );
        let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("capabilities");
        let files: Vec<_> = std::fs::read_dir(folder)
            .unwrap()
            .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        assert_eq!(files, vec!["default.json".to_string()]);
    }
}
