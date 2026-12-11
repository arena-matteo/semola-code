//! Workspace folders and files, and the explorer's listing.

use semola_core::ipc_error::IpcError;
use semola_core::{logging, Session};
use serde_json::Value;
use tauri::State;

use super::files::{file_event_fields, log_file_event};

pub(crate) fn log_workspace_open(ws: &semola_workspace::Workspace, source: &str) {
    let settings = ws.settings.as_object().map_or(0, |m| m.len());
    logging::log_event(
        "workspace.open",
        serde_json::json!({
            "path": ws.path,
            "folders": ws.folders.iter().filter(|f| f.exists).count(),
            "missing": ws.folders.iter().filter(|f| !f.exists).count(),
            "settings": settings,
            "source": source,
        }),
    );
}

/// One level of a workspace folder for the explorer (`explorer.list`).
#[tauri::command]
pub async fn list_dir(
    state: State<'_, Session>,
    path: String,
) -> Result<semola_workspace::Listing, IpcError> {
    let started = std::time::Instant::now();
    let result = semola_workspace::list_dir(&state.scope, std::path::Path::new(&path));
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    if let Ok(listing) = &result {
        fields.insert("entries".into(), listing.entries.len().into());
        fields.insert("skipped".into(), listing.skipped.into());
    }
    log_file_event("explorer.list", fields, result.is_err());
    result
}

/// Opens a workspace file in scope (picked, or the open one again after an edit): its folders
/// replace the current workspace folders (`workspace.open`).
#[tauri::command]
pub async fn open_workspace(
    state: State<'_, Session>,
    path: String,
    source: Option<String>,
) -> Result<semola_workspace::Workspace, IpcError> {
    let file = state.scope.check(std::path::Path::new(&path))?;
    // Read first, so a broken file leaves the current folders alone.
    let text = std::fs::read_to_string(&file).map_err(|e| IpcError::from_io(&e, &file))?;
    semola_workspace::parse_workspace(&file, &text)?;
    state.scope.clear_roots();
    let ws = semola_workspace::read_workspace(&state.scope, &file)?;
    log_workspace_open(&ws, source.as_deref().unwrap_or("dialog"));
    Ok(ws)
}

/// Writes a workspace file in scope; its folders must be the open ones (`workspace.save`).
#[tauri::command]
pub async fn save_workspace(
    state: State<'_, Session>,
    path: String,
    json: Value,
) -> Result<(), IpcError> {
    let started = std::time::Instant::now();
    let result =
        semola_workspace::write_workspace(&state.scope, std::path::Path::new(&path), &json);
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    let folders = json
        .get("folders")
        .and_then(Value::as_array)
        .map_or(0, |f| f.len());
    fields.insert("folders".into(), folders.into());
    log_file_event("workspace.save", fields, result.is_err());
    result
}

/// Removes a workspace folder from the scope (files opened from it stay reachable).
#[tauri::command]
pub fn remove_root(state: State<'_, Session>, path: String) -> bool {
    let removed = state.scope.remove_root(std::path::Path::new(&path));
    logging::log_event(
        "explorer.root",
        serde_json::json!({"action": "remove", "path": path, "removed": removed}),
    );
    removed
}

/// Closes the workspace: no workspace folders any more.
#[tauri::command]
pub fn close_workspace(state: State<'_, Session>) {
    state.scope.clear_roots();
    logging::log_event("workspace.close", Value::Null);
}
