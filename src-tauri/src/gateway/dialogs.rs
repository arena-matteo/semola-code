//! OS dialogs: Open, Save, folder and workspace-file pickers, the save question, and the
//! unsaved-changes report of the close guard. The dialogs themselves are in `semola_dialogs`.

use super::project::OpenProject;
use semola_core::ipc_error::IpcError;
use semola_core::{logging, Session};
use semola_dialogs::{self as dialog, Guard, Prompt, SaveChoice, SavePrompt};
use tauri::{Emitter, Runtime, State, WebviewWindow};

/// The event that asks the front end for the close question (xdg-portal-dialogs), with the
/// question's texts (`DiscardPrompt`); the answer is `discard_and_close` or nothing.
pub const CLOSE_REQUESTED: &str = "close-requested";

/// Shows the Open dialog; returns the picked file, now in scope, or null if cancelled.
#[tauri::command]
pub async fn pick_open_file<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, Session>,
    title: Option<String>,
) -> Result<Option<String>, IpcError> {
    dialog::pick_open_file(&window, &state.scope, title)
}

/// Shows the Save dialog; returns the chosen file, now in scope, or null if cancelled.
#[tauri::command]
pub async fn pick_save_file<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, Session>,
    title: Option<String>,
    suggested_name: Option<String>,
) -> Result<Option<String>, IpcError> {
    dialog::pick_save_file(&window, &state.scope, title, suggested_name)
}

/// Shows the folder dialog; the picked folder becomes a workspace folder (`explorer.root`) and
/// is returned canonical, or null if cancelled.
#[tauri::command]
pub async fn pick_folder<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, Session>,
    open: State<'_, OpenProject>,
    title: Option<String>,
) -> Result<Option<String>, IpcError> {
    let mut at = 0;
    let chosen = || at = open.next_choice();
    let Some(root) = dialog::pick_folder(&window, &state.scope, title, chosen)? else {
        return Ok(None);
    };
    let path = root.display().to_string();
    open.choose_folder(&state.data_dir.path, &state.scope, &root, at);
    open.note_folders(&state.data_dir.path, std::slice::from_ref(&path));
    logging::log_event(
        "explorer.root",
        serde_json::json!({"action": "add", "path": root.display().to_string(), "source": "dialog"}),
    );
    Ok(Some(root.display().to_string()))
}

/// Shows the Open or Save dialog for a workspace file; the file joins the scope.
#[tauri::command]
pub async fn pick_workspace_file<R: Runtime>(
    window: WebviewWindow<R>,
    state: State<'_, Session>,
    open: State<'_, OpenProject>,
    save: bool,
    title: Option<String>,
    filter_name: Option<String>,
    suggested_name: Option<String>,
) -> Result<Option<String>, IpcError> {
    let mut opening = None;
    let picked = dialog::pick_workspace_file(
        &window,
        &state.scope,
        save,
        title,
        filter_name,
        suggested_name,
        || opening = (!save).then(|| open.begin()),
    )?;
    if let (Some(file), Some(opening)) = (&picked, opening) {
        open.picked(std::path::Path::new(file), opening);
    }
    Ok(picked)
}

/// Asks whether to save a document's changes before its tab closes: Save, Don't Save or Cancel.
#[tauri::command]
pub async fn confirm_save<R: Runtime>(window: WebviewWindow<R>, prompt: SavePrompt) -> SaveChoice {
    dialog::confirm_save(&window, prompt)
}

/// Whether the OS can ask the questions now, and what to install when it cannot
/// (xdg-portal-dialogs): looked up on each call, so an install is seen without a restart.
#[tauri::command]
pub fn question_support() -> dialog::questions::QuestionSupport {
    dialog::questions::question_support()
}

/// Window events: a close with unsaved changes is asked by the OS, or by the front end through
/// [`CLOSE_REQUESTED`] where the OS cannot ask.
pub fn on_window_event<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    let tauri::WindowEvent::CloseRequested { api, .. } = event else {
        return;
    };
    if let Some((webview, prompt)) = dialog::on_close_requested(window, api) {
        logging::log_event("app.closeGuard", serde_json::json!({ "question": "inApp" }));
        if let Err(e) = webview.emit_to(webview.label(), CLOSE_REQUESTED, &prompt) {
            logging::log_event(
                "app.closeGuard",
                serde_json::json!({ "error": e.to_string() }),
            );
        }
    }
}

/// "Discard" in the front end's close question: the window closes without saving.
#[tauri::command]
pub fn discard_and_close<R: Runtime>(window: WebviewWindow<R>) -> Result<(), IpcError> {
    dialog::discard_and_close(&window)
}

/// The UI reports unsaved changes (and the texts of the close question).
#[tauri::command]
pub fn set_dirty(guard: State<'_, Guard>, dirty: bool, prompt: Option<Prompt>) {
    guard.set(dirty, prompt);
}

#[cfg(test)]
mod tests {
    /// The web view gets no dialog or file-system permission: dialogs are opened by Rust only.
    #[test]
    fn dialog_capability_grants_no_dialog_or_fs_permission() {
        let cap: serde_json::Value =
            serde_json::from_str(include_str!("../../capabilities/default.json")).unwrap();
        let permissions = cap["permissions"].as_array().unwrap();
        assert!(!permissions.is_empty());
        for p in permissions {
            let p = p.as_str().unwrap();
            assert!(!p.starts_with("dialog:") && !p.starts_with("fs:"), "{p}");
        }
    }
}
