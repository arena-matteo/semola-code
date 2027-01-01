//! Workspace folders and files, and the explorer's listing.

use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::{logging, Session};
use serde_json::Value;
use tauri::{AppHandle, Manager, Runtime, State};

use super::files::{file_event_fields, log_file_event};
use super::project::{open_workspace_file, save_workspace_file, OpenProject};
use semola_workspace::recent::Project;
use semola_workspace::RenamedFolder;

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

/// What may wait for a slow drive runs on a thread of its own, so that the other commands go on.
async fn on_its_own_thread<T: Send + 'static>(
    work: impl FnOnce() -> Result<T, IpcError> + Send + 'static,
) -> Result<T, IpcError> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .unwrap_or_else(|e| Err(IpcError::new(IpcErrorCode::Internal, e.to_string())))
}

/// Opens a workspace file the user chose (picked, or the open one again after an edit): its folders
/// replace the current workspace folders (`workspace.open`). Null when another project was opened in
/// the meantime.
#[tauri::command]
pub async fn open_workspace<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    source: Option<String>,
) -> Result<Option<semola_workspace::Workspace>, IpcError> {
    let reload = source.as_deref() == Some("reload");
    let opening = app
        .state::<OpenProject>()
        .opening(std::path::Path::new(&path), reload);
    let opened = on_its_own_thread(move || {
        let (state, open) = (app.state::<Session>(), app.state::<OpenProject>());
        let file = std::path::Path::new(&path);
        open_workspace_file(&state.data_dir.path, &state.scope, &open, opening, file)
    })
    .await?;
    if let Some(ws) = &opened {
        log_workspace_open(ws, source.as_deref().unwrap_or("dialog"));
    }
    Ok(opened)
}

/// Writes a workspace file the user chose; its folders must be the open ones (`workspace.save`).
/// Returns its path as the disk gives it.
#[tauri::command]
pub async fn save_workspace<R: Runtime>(
    app: AppHandle<R>,
    path: String,
    json: Value,
) -> Result<String, IpcError> {
    let started = std::time::Instant::now();
    let turn = app.state::<OpenProject>().turn();
    let (file, content) = (path.clone(), json.clone());
    let result = on_its_own_thread(move || {
        let (state, open) = (app.state::<Session>(), app.state::<OpenProject>());
        let file = std::path::Path::new(&file);
        save_workspace_file(
            &state.data_dir.path,
            &state.scope,
            &open,
            turn,
            file,
            &content,
        )
    })
    .await;
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    let folders = json
        .get("folders")
        .and_then(Value::as_array)
        .map_or(0, |f| f.len());
    fields.insert("folders".into(), folders.into());
    log_file_event("workspace.save", fields, result.is_err());
    result
}

/// Follows the workspace folders that only got another name on the disk, and returns them
/// (`explorer.root`, action `rename`). Not a folder moved elsewhere, nor
/// those a workspace file lists.
#[tauri::command]
pub async fn follow_renamed_folders<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<RenamedFolder>, IpcError> {
    let followed = on_its_own_thread(move || {
        let (state, open) = (app.state::<Session>(), app.state::<OpenProject>());
        Ok(open.follow_renamed(&state.data_dir.path, &state.scope))
    })
    .await?;
    for folder in &followed {
        logging::log_event(
            "explorer.root",
            serde_json::json!({"action": "rename", "path": folder.to, "source": "refresh"}),
        );
    }
    Ok(followed)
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
    open.replace(&state.data_dir.path, open.next_choice(), |project| {
        state.scope.clear_roots();
        *project = Project::default();
    });
    logging::log_event("workspace.close", Value::Null);
    Ok(())
}
