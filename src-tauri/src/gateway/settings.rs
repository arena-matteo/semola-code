//! Settings files (`read_settings`, `write_settings`), what is remembered of each workspace
//! (`read_workspace_state`, `write_workspace_state`) and of the last use of the app
//! (`read_session`, `write_session`), the user's themes (`list_user_themes`) and
//! syntax palettes (`list_syntax_palettes`, `write_syntax_palette`, `delete_syntax_palette`).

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
    let result = semola_settings::read_settings(&state.data_dir.path, &file);
    log_settings_event(&state, "settings.read", &file, result.as_ref());
    result
}

#[tauri::command]
pub fn write_settings(
    state: State<'_, Session>,
    file: String,
    json: Value,
) -> Result<(), IpcError> {
    let result = semola_settings::write_settings(&state.data_dir.path, &file, &json);
    log_settings_event(
        &state,
        "settings.write",
        &file,
        result.as_ref().map(|_| &json),
    );
    result
}

/// What is remembered of a workspace, by section (m1-layout-persistence); logs `state.read` without
/// path nor name of the file. A missing or damaged file is an empty object; one that cannot be read
/// is an error.
#[tauri::command]
pub async fn read_workspace_state(
    state: State<'_, Session>,
    file: Option<String>,
    folders: Vec<String>,
) -> Result<Value, IpcError> {
    let read =
        semola_settings::read_workspace_state(&state.data_dir.path, file.as_deref(), &folders);
    let outcome = read.as_ref().map_or("unreadable", |read| read.outcome);
    logging::log_event("state.read", serde_json::json!({ "outcome": outcome }));
    read.map(|read| read.json)
}

/// Writes one section of it; logs `state.write`, with the code alone of an error.
#[tauri::command]
pub async fn write_workspace_state(
    state: State<'_, Session>,
    file: Option<String>,
    folders: Vec<String>,
    section: String,
    json: Value,
) -> Result<(), IpcError> {
    let dir = &state.data_dir.path;
    let result =
        semola_settings::write_workspace_state(dir, file.as_deref(), &folders, &section, &json);
    log_section_written("state.write", &section, &result);
    result
}

fn log_section_written(name: &str, section: &str, result: &Result<(), IpcError>) {
    match result {
        Ok(()) => logging::log_event(name, serde_json::json!({ "section": section })),
        Err(e) => log::warn!(
            target: logging::EVENT_TARGET,
            "{}",
            logging::event(name, &serde_json::json!({ "error": e.code }))
        ),
    }
}

/// What the app remembers of its last use, by section (m1-remember-session): the terminals and the
/// epoch converter. Logs `session.read` with the outcome alone.
#[tauri::command]
pub async fn read_session(state: State<'_, Session>) -> Result<Value, IpcError> {
    let read = semola_settings::read_session(&state.data_dir.path);
    let outcome = read.as_ref().map_or("unreadable", |read| read.outcome);
    logging::log_event("session.read", serde_json::json!({ "outcome": outcome }));
    read.map(|read| read.json)
}

/// Writes one section of it; logs `session.write`, with the code alone of an error.
#[tauri::command]
pub async fn write_session(
    state: State<'_, Session>,
    section: String,
    json: Value,
) -> Result<(), IpcError> {
    let result = semola_settings::write_session(&state.data_dir.path, &section, &json);
    log_section_written("session.write", &section, &result);
    result
}

/// The user's color themes in `<data>/themes` (m1-themes); logs `themes.list` with counts only.
#[tauri::command]
pub fn list_user_themes(
    state: State<'_, Session>,
) -> Result<semola_settings::UserThemes, IpcError> {
    let result = semola_settings::list_user_themes(&state.data_dir.path);
    match &result {
        Ok(found) => logging::log_event(
            "themes.list",
            serde_json::json!({
                "themes": found.themes.len(),
                "errors": found.errors.len(),
                "skipped": found.skipped,
            }),
        ),
        Err(e) => log::warn!(
            target: logging::EVENT_TARGET,
            "{}",
            logging::event("themes.list", &serde_json::json!({ "error": e }))
        ),
    }
    result
}

/// The user's syntax palettes in `<data>/syntax-palettes` (m1-syntax-palettes); counts only.
#[tauri::command]
pub fn list_syntax_palettes(
    state: State<'_, Session>,
) -> Result<semola_settings::SyntaxPalettes, IpcError> {
    let result = semola_settings::list_syntax_palettes(&state.data_dir.path);
    match &result {
        Ok(found) => logging::log_event(
            "palettes.list",
            serde_json::json!({
                "palettes": found.palettes.len(),
                "errors": found.errors.len(),
                "skipped": found.skipped,
            }),
        ),
        Err(e) => log_palette_error("palettes.list", None, e),
    }
    result
}

/// Writes one palette file atomically; logs `palette.write {id}` without its content.
#[tauri::command]
pub fn write_syntax_palette(
    state: State<'_, Session>,
    id: String,
    json: Value,
) -> Result<(), IpcError> {
    let result = semola_settings::write_syntax_palette(&state.data_dir.path, &id, &json);
    match &result {
        Ok(()) => logging::log_event("palette.write", serde_json::json!({ "id": id })),
        Err(e) => log_palette_error("palette.write", Some(&id), e),
    }
    result
}

/// Deletes one palette file; logs `palette.delete {id}`.
#[tauri::command]
pub fn delete_syntax_palette(state: State<'_, Session>, id: String) -> Result<(), IpcError> {
    let result = semola_settings::delete_syntax_palette(&state.data_dir.path, &id);
    match &result {
        Ok(()) => logging::log_event("palette.delete", serde_json::json!({ "id": id })),
        Err(e) => log_palette_error("palette.delete", Some(&id), e),
    }
    result
}

fn log_palette_error(name: &str, id: Option<&str>, e: &IpcError) {
    log::warn!(
        target: logging::EVENT_TARGET,
        "{}",
        logging::event(name, &serde_json::json!({ "id": id, "error": e }))
    );
}
