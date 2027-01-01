//! Native Open/Save dialogs, the save-before-closing question and the unsaved-changes guard,
//! all opened from Rust.
//!
//! The web view has no dialog or file-system permission: it asks Rust to show a dialog, and
//! the path the user picks is added to the session [`Scope`], which is what lets `read_file`
//! and `write_file` reach it. The UI passes the dialog texts, so they go through `t()`.

pub mod questions;

use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::logging;
use semola_core::scope::Scope;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::{Manager, Runtime, WebviewWindow};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};

/// Texts of the window-close question ("discard unsaved changes?"); two buttons. Sent back to the
/// front end with `close-requested` when it asks the question itself.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize, Serialize)]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[cfg_attr(feature = "bindings", ts(rename = "DiscardPrompt"))]
#[serde(rename_all = "camelCase")]
pub struct Prompt {
    pub title: String,
    pub message: String,
    pub discard: String,
    pub cancel: String,
}

impl Default for Prompt {
    /// Used only if the window is closed before the UI has sent its translated texts.
    fn default() -> Self {
        Prompt {
            title: "Unsaved changes".into(),
            message: "Discard the unsaved changes?".into(),
            discard: "Discard".into(),
            cancel: "Cancel".into(),
        }
    }
}

/// Texts of the "save changes before closing?" question asked when a tab is closed
/// (m1-tabs-documents).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct SavePrompt {
    pub title: String,
    pub message: String,
    pub save: String,
    pub discard: String,
    pub cancel: String,
}

/// Answer to a [`SavePrompt`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[cfg_attr(feature = "bindings", derive(serde::Deserialize))]
#[cfg_attr(feature = "bindings", derive(ts_rs::TS))]
#[serde(rename_all = "lowercase")]
pub enum SaveChoice {
    Save,
    Discard,
    Cancel,
}

/// Maps the dialog's result to a choice. Depending on the OS back end, the plugin reports a
/// custom button either as Yes/No or by its label; anything else (closing the dialog) cancels.
pub fn save_choice(result: &MessageDialogResult, prompt: &SavePrompt) -> SaveChoice {
    match result {
        MessageDialogResult::Yes => SaveChoice::Save,
        MessageDialogResult::No => SaveChoice::Discard,
        MessageDialogResult::Custom(label) if *label == prompt.save => SaveChoice::Save,
        MessageDialogResult::Custom(label) if *label == prompt.discard => SaveChoice::Discard,
        _ => SaveChoice::Cancel,
    }
}

/// Whether any open document has unsaved changes, as reported by the UI with `set_dirty`.
#[derive(Debug, Default)]
pub struct Guard {
    dirty: AtomicBool,
    prompt: Mutex<Option<Prompt>>,
}

impl Guard {
    pub fn set(&self, dirty: bool, prompt: Option<Prompt>) {
        if prompt.is_some() {
            *self.prompt.lock().unwrap_or_else(|e| e.into_inner()) = prompt;
        }
        self.dirty.store(dirty, Ordering::SeqCst);
    }

    /// The question to ask before closing, or `None` if the window may close.
    pub fn close_prompt(&self) -> Option<Prompt> {
        if !self.dirty.load(Ordering::SeqCst) {
            return None;
        }
        let prompt = self.prompt.lock().unwrap_or_else(|e| e.into_inner());
        Some(prompt.clone().unwrap_or_default())
    }
}

/// Adds the picked path (if any) to the scope and returns it in canonical form.
pub fn register_pick(scope: &Scope, picked: Option<PathBuf>) -> Result<Option<String>, IpcError> {
    match picked {
        None => Ok(None),
        Some(path) => Ok(Some(scope.allow(&path)?.display().to_string())),
    }
}

fn picked_path(picked: Option<tauri_plugin_dialog::FilePath>) -> Result<Option<PathBuf>, IpcError> {
    picked
        .map(|p| {
            p.into_path()
                .map_err(|e| IpcError::new(IpcErrorCode::InvalidName, e.to_string()))
        })
        .transpose()
}

/// Shows the Open dialog; returns the picked file, now in scope, or None if cancelled.
pub fn pick_open_file<R: Runtime>(
    window: &WebviewWindow<R>,
    scope: &Scope,
    title: Option<String>,
) -> Result<Option<String>, IpcError> {
    let mut dialog = window.dialog().file().set_parent(window);
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    register_pick(scope, picked_path(dialog.blocking_pick_file())?)
}

/// Shows the Save dialog; returns the chosen file, now in scope, or None if cancelled.
pub fn pick_save_file<R: Runtime>(
    window: &WebviewWindow<R>,
    scope: &Scope,
    title: Option<String>,
    suggested_name: Option<String>,
) -> Result<Option<String>, IpcError> {
    let mut dialog = window.dialog().file().set_parent(window);
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    if let Some(name) = suggested_name {
        dialog = dialog.set_file_name(name);
    }
    register_pick(scope, picked_path(dialog.blocking_save_file())?)
}

/// Shows the folder dialog; the picked folder becomes a workspace folder (root) and is
/// returned canonical, or None if cancelled (m1-explorer-multiroot). `chosen` is called as soon as
/// the user chose one: what follows asks the disk, and may wait.
pub fn pick_folder<R: Runtime>(
    window: &WebviewWindow<R>,
    scope: &Scope,
    title: Option<String>,
    chosen: impl FnOnce(),
) -> Result<Option<PathBuf>, IpcError> {
    let Some(path) = choose_folder(window, title)? else {
        return Ok(None);
    };
    chosen();
    Ok(Some(scope.add_root(&path)?))
}

/// Shows the folder dialog; the picked folder is returned as it is, not yet reachable, or None if
/// cancelled.
pub fn choose_folder<R: Runtime>(
    window: &WebviewWindow<R>,
    title: Option<String>,
) -> Result<Option<PathBuf>, IpcError> {
    let mut dialog = window.dialog().file().set_parent(window);
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    picked_path(dialog.blocking_pick_folder())
}

/// Shows the Open or Save dialog for a workspace file (`.semola-workspace`); the file joins the
/// scope. `save` picks a target, else an existing file. `chosen` is called as soon as the user chose
/// one: what follows asks the disk, and may wait.
pub fn pick_workspace_file<R: Runtime>(
    window: &WebviewWindow<R>,
    scope: &Scope,
    save: bool,
    title: Option<String>,
    filter_name: Option<String>,
    suggested_name: Option<String>,
    chosen: impl FnOnce(),
) -> Result<Option<String>, IpcError> {
    let mut dialog = window.dialog().file().set_parent(window).add_filter(
        filter_name.unwrap_or_else(|| "Semola Code workspace".into()),
        &[semola_core::startup::WORKSPACE_EXTENSION],
    );
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    let picked = if save {
        if let Some(name) = suggested_name {
            dialog = dialog.set_file_name(name);
        }
        dialog.blocking_save_file()
    } else {
        dialog.blocking_pick_file()
    };
    if picked.is_some() {
        chosen();
    }
    register_workspace(scope, picked_path(picked)?, save)
}

/// As [`register_pick`], for a workspace file: one chosen to be opened may open the folders it lists,
/// one chosen to be written may not (m1-page-limits).
pub fn register_workspace(
    scope: &Scope,
    picked: Option<PathBuf>,
    save: bool,
) -> Result<Option<String>, IpcError> {
    let picked = register_pick(scope, picked)?;
    if let Some(file) = picked.as_deref().map(std::path::Path::new) {
        if save {
            scope.choose_workspace_target(file);
        } else {
            scope.choose_workspace(file);
        }
    }
    Ok(picked)
}

fn ask<R: Runtime>(
    window: &WebviewWindow<R>,
    prompt: Prompt,
) -> tauri_plugin_dialog::MessageDialogBuilder<R> {
    window
        .dialog()
        .message(prompt.message)
        .title(prompt.title)
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::OkCancelCustom(
            prompt.discard,
            prompt.cancel,
        ))
        .parent(window)
}

/// Asks whether to save a document's changes before its tab closes: Save, Don't Save or Cancel.
pub fn confirm_save<R: Runtime>(window: &WebviewWindow<R>, prompt: SavePrompt) -> SaveChoice {
    let result = window
        .dialog()
        .message(prompt.message.clone())
        .title(prompt.title.clone())
        .kind(MessageDialogKind::Warning)
        .buttons(MessageDialogButtons::YesNoCancelCustom(
            prompt.save.clone(),
            prompt.discard.clone(),
            prompt.cancel.clone(),
        ))
        .parent(window)
        .blocking_show_with_result();
    save_choice(&result, &prompt)
}

/// Field of the `app.closeGuard` event.
pub fn close_choice(discard: bool) -> serde_json::Value {
    serde_json::json!({ "choice": if discard { "discard" } else { "cancel" } })
}

/// What a window close does: close, ask the OS's question, or let the front end ask it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CloseAction {
    Close,
    AskNative(Prompt),
    AskInApp(Prompt),
}

/// The close decision from the guard's question (`None`: no unsaved changes) and whether the OS
/// can ask (xdg-portal-dialogs: Linux without zenity cannot).
pub fn close_action(prompt: Option<Prompt>, native: bool) -> CloseAction {
    match prompt {
        None => CloseAction::Close,
        Some(prompt) if native => CloseAction::AskNative(prompt),
        Some(prompt) => CloseAction::AskInApp(prompt),
    }
}

/// Window close with unsaved changes: keeps the window open and asks; "Discard" closes it.
/// Returns the question when the front end must ask it (the gateway sends `close-requested`).
pub fn on_close_requested<R: Runtime>(
    window: &tauri::Window<R>,
    api: &tauri::CloseRequestApi,
) -> Option<(WebviewWindow<R>, Prompt)> {
    let guard = window.try_state::<Guard>()?;
    let webview = window.get_webview_window(window.label())?;
    let action = close_action(guard.close_prompt(), questions::native_questions());
    let prompt = match action {
        CloseAction::Close => return None,
        CloseAction::AskInApp(prompt) => {
            api.prevent_close();
            return Some((webview, prompt));
        }
        CloseAction::AskNative(prompt) => prompt,
    };
    api.prevent_close();
    let target = webview.clone();
    ask(&webview, prompt).show(move |discard| {
        logging::log_event("app.closeGuard", close_choice(discard));
        if discard {
            if let Some(guard) = target.try_state::<Guard>() {
                guard.set(false, None);
            }
            let _ = target.destroy();
        }
    });
    None
}

/// "Discard" in the front end's close question: clears the guard, logs it, closes the window.
pub fn discard_and_close<R: Runtime>(window: &WebviewWindow<R>) -> Result<(), IpcError> {
    if let Some(guard) = window.try_state::<Guard>() {
        guard.set(false, None);
    }
    logging::log_event(
        "app.closeGuard",
        serde_json::json!({ "choice": "discard", "question": "inApp" }),
    );
    window
        .destroy()
        .map_err(|e| IpcError::new(IpcErrorCode::Io, e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;

    #[test]
    fn dialog_a_workspace_file_to_write_opens_none_of_its_folders() {
        let tmp = TempDir::new("dialog-workspace");
        let file = tmp.path().join("w.semola-workspace");
        std::fs::write(&file, r#"{"folders": [{"path": "."}]}"#).unwrap();
        let scope = Scope::new(&tmp.path().join("data"));
        let listed = |save| {
            let path = register_workspace(&scope, Some(file.clone()), save).unwrap();
            let path = PathBuf::from(path.unwrap());
            assert!(scope.check_workspace(&path).is_ok());
            scope.listed(&path).len()
        };
        assert_eq!((listed(true), listed(false)), (0, 1));
        assert_eq!(register_workspace(&scope, None, true).unwrap(), None);
    }

    #[test]
    fn dialog_close_asks_natively_or_in_the_app_only_with_unsaved_changes() {
        let prompt = Prompt::default();
        assert_eq!(close_action(None, true), CloseAction::Close);
        assert_eq!(close_action(None, false), CloseAction::Close);
        assert_eq!(
            close_action(Some(prompt.clone()), true),
            CloseAction::AskNative(prompt.clone())
        );
        assert_eq!(
            close_action(Some(prompt.clone()), false),
            CloseAction::AskInApp(prompt.clone())
        );
        // The front end gets the texts in camelCase, as it sent them.
        assert_eq!(
            serde_json::to_value(&prompt).unwrap(),
            serde_json::json!({
                "title": "Unsaved changes",
                "message": "Discard the unsaved changes?",
                "discard": "Discard",
                "cancel": "Cancel"
            })
        );
    }

    #[test]
    fn dialog_guard_blocks_close_only_with_unsaved_changes() {
        let guard = Guard::default();
        assert_eq!(guard.close_prompt(), None);
        guard.set(true, None);
        assert_eq!(guard.close_prompt(), Some(Prompt::default()));
        let it = Prompt {
            title: "Modifiche non salvate".into(),
            message: "Scartare le modifiche?".into(),
            discard: "Scarta".into(),
            cancel: "Annulla".into(),
        };
        guard.set(true, Some(it.clone()));
        assert_eq!(guard.close_prompt(), Some(it.clone()));
        // Later updates without texts keep the last ones.
        guard.set(false, None);
        assert_eq!(guard.close_prompt(), None);
        guard.set(true, None);
        assert_eq!(guard.close_prompt(), Some(it));
    }

    #[test]
    fn dialog_picked_paths_enter_the_scope() {
        let data = TempDir::new("dialog-data");
        let user = TempDir::new("dialog-user");
        let scope = Scope::new(data.path());
        let file = user.path().join("picked.txt");
        std::fs::write(&file, "hello").unwrap();
        assert_eq!(
            scope.check(&file).unwrap_err().code,
            IpcErrorCode::OutOfScope
        );
        assert_eq!(register_pick(&scope, None).unwrap(), None);
        assert!(scope.check(&file).is_err());
        let path = register_pick(&scope, Some(file.clone())).unwrap().unwrap();
        assert_eq!(PathBuf::from(&path), std::fs::canonicalize(&file).unwrap());
        assert_eq!(scope.check(&file).unwrap(), PathBuf::from(&path));
        // A Save As target that does not exist yet.
        let target = user.path().join("new.txt");
        assert!(scope.check(&target).is_err());
        register_pick(&scope, Some(target.clone())).unwrap();
        assert!(scope.check(&target).is_ok());
        let relative = register_pick(&scope, Some(PathBuf::from("rel.txt"))).unwrap_err();
        assert_eq!(relative.code, IpcErrorCode::OutOfScope);
    }

    #[test]
    fn dialog_prompt_comes_in_camel_case_and_choices_are_logged() {
        let p: Prompt = serde_json::from_value(serde_json::json!({
            "title": "t", "message": "m", "discard": "d", "cancel": "c"
        }))
        .unwrap();
        assert_eq!(p.discard, "d");
        assert_eq!(close_choice(true), serde_json::json!({"choice": "discard"}));
        assert_eq!(close_choice(false), serde_json::json!({"choice": "cancel"}));
    }

    fn save_prompt() -> SavePrompt {
        serde_json::from_value(serde_json::json!({
            "title": "Unsaved changes", "message": "Save the changes to a.txt?",
            "save": "Save", "discard": "Don't Save", "cancel": "Cancel"
        }))
        .unwrap()
    }

    #[test]
    fn dialog_save_prompt_answers_map_to_save_discard_or_cancel() {
        let prompt = save_prompt();
        assert_eq!(prompt.discard, "Don't Save");
        let cases = [
            (MessageDialogResult::Yes, SaveChoice::Save),
            (MessageDialogResult::No, SaveChoice::Discard),
            (MessageDialogResult::Cancel, SaveChoice::Cancel),
            (MessageDialogResult::Ok, SaveChoice::Cancel),
            (MessageDialogResult::Custom("Save".into()), SaveChoice::Save),
            (
                MessageDialogResult::Custom("Don't Save".into()),
                SaveChoice::Discard,
            ),
            (
                MessageDialogResult::Custom("Cancel".into()),
                SaveChoice::Cancel,
            ),
            (
                MessageDialogResult::Custom("other".into()),
                SaveChoice::Cancel,
            ),
        ];
        for (result, choice) in cases {
            assert_eq!(save_choice(&result, &prompt), choice, "{result:?}");
        }
    }

    #[test]
    fn dialog_save_choice_is_sent_in_lowercase() {
        let json =
            serde_json::to_value([SaveChoice::Save, SaveChoice::Discard, SaveChoice::Cancel])
                .unwrap();
        assert_eq!(json, serde_json::json!(["save", "discard", "cancel"]));
    }
}
