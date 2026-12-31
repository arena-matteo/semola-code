//! Workspace folders and files, and the explorer's listing.

use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::{logging, Session};
use serde_json::Value;
use tauri::State;

use super::files::{file_event_fields, log_file_event};
use super::project::OpenProject;
use semola_workspace::recent::{project_in, Project};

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

/// Creates a file or folder (one or more name segments) in a folder of the workspace, never over
/// an existing path (`explorer.create`).
#[tauri::command]
pub async fn create_entry(
    state: State<'_, Session>,
    parent: String,
    name: String,
    kind: semola_workspace::NewEntryKind,
) -> Result<semola_workspace::Created, IpcError> {
    let started = std::time::Instant::now();
    let result =
        semola_workspace::create_entry(&state.scope, std::path::Path::new(&parent), &name, kind);
    let path = match &result {
        Ok(made) => made.path.clone(),
        Err(_) => std::path::Path::new(&parent)
            .join(&name)
            .display()
            .to_string(),
    };
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    fields.insert(
        "kind".into(),
        serde_json::to_value(kind).unwrap_or_default(),
    );
    if let Ok(made) = &result {
        fields.insert("folders".into(), made.folders.len().into());
        let warnings: Vec<Value> = made
            .warnings
            .iter()
            .map(|w| serde_json::to_value(w.issue).unwrap_or_default())
            .collect();
        fields.insert("warnings".into(), warnings.into());
    }
    log_file_event("explorer.create", fields, result.is_err());
    result
}

/// Renames a file in its own folder (m1-suggest-save-format, THINK decision 3): the Rename of the
/// save-format suggestion; `replace` only after the user said so. Logs `file.rename`.
#[tauri::command]
pub async fn rename_file(
    state: State<'_, Session>,
    path: String,
    new_name: String,
    replace: bool,
) -> Result<String, IpcError> {
    let started = std::time::Instant::now();
    let result = semola_workspace::rename_file(
        &state.scope,
        std::path::Path::new(&path),
        &new_name,
        replace,
    );
    let shown = result.as_ref().map_or(path.as_str(), String::as_str);
    let mut fields = file_event_fields(shown, started, result.as_ref().err());
    fields.insert("replace".into(), replace.into());
    log_file_event("file.rename", fields, result.is_err());
    result
}

/// Opens a workspace file the user chose (picked, or the open one again after an edit): its folders
/// replace the current workspace folders (`workspace.open`).
#[tauri::command]
pub async fn open_workspace(
    state: State<'_, Session>,
    open: State<'_, OpenProject>,
    path: String,
    source: Option<String>,
) -> Result<semola_workspace::Workspace, IpcError> {
    let file = state.scope.check_workspace(std::path::Path::new(&path))?;
    let turn = open.begin();
    // Read first, so a broken file leaves the current folders alone. A folder on a slow drive may
    // take long: what the user opens in the meantime stays.
    let text = std::fs::read_to_string(&file).map_err(|e| IpcError::from_io(&e, &file))?;
    let ws = semola_workspace::parse_workspace(&file, &text)?;
    if !open.open(&state.data_dir.path, &state.scope, turn, &ws) {
        return Err(IpcError::new(
            IpcErrorCode::Internal,
            "another project was opened in the meantime",
        ));
    }
    log_workspace_open(&ws, source.as_deref().unwrap_or("dialog"));
    Ok(ws)
}

/// Writes a workspace file the user chose; its folders must be the open ones (`workspace.save`).
#[tauri::command]
pub async fn save_workspace(
    state: State<'_, Session>,
    open: State<'_, OpenProject>,
    path: String,
    json: Value,
) -> Result<(), IpcError> {
    let started = std::time::Instant::now();
    let turn = open.turn();
    let result = state
        .scope
        .check_workspace(std::path::Path::new(&path))
        .and_then(|file| {
            semola_workspace::write_workspace(&state.scope, &file, &json)?;
            // Now that it exists, the disk may write its name in another form.
            let file = std::fs::canonicalize(&file).unwrap_or(file);
            state.scope.choose_workspace(&file);
            open.saved(&state.data_dir.path, turn, project_in(&file)?);
            Ok(())
        });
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
pub async fn remove_root(
    state: State<'_, Session>,
    open: State<'_, OpenProject>,
    path: String,
) -> Result<bool, IpcError> {
    let removed = state.scope.remove_root(std::path::Path::new(&path));
    open.change(&state.data_dir.path, |project| project.remove_folder(&path));
    logging::log_event(
        "explorer.root",
        serde_json::json!({"action": "remove", "path": path, "removed": removed}),
    );
    Ok(removed)
}

/// Closes the workspace: no workspace folders any more.
#[tauri::command]
pub async fn close_workspace(
    state: State<'_, Session>,
    open: State<'_, OpenProject>,
) -> Result<(), IpcError> {
    open.replace(&state.data_dir.path, |project| {
        state.scope.clear_roots();
        *project = Project::default();
    });
    logging::log_event("workspace.close", Value::Null);
    Ok(())
}
