//! App information and the command line's files and workspace, handed out once.

use super::project::{project_at_start, project_shown_again, OpenProject};
use semola_core::data_dir::Resolved;
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::scope::Scope;
use semola_core::{logging, startup, Session};
use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, State};

/// The command line's files and workspace, handed out once to the front end (module resource;
/// the paths themselves stay in the [`Session`]).
#[derive(Default)]
pub struct StartupHandout {
    pub files: std::sync::Mutex<Vec<String>>,
    pub workspace: std::sync::Mutex<Option<StartupWorkspace>>,
}

/// What the command line asked to open besides files: a workspace file (read, or the error
/// reading it) and folders, already workspace folders.
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct StartupWorkspace {
    pub workspace: Option<semola_workspace::Workspace>,
    pub error: Option<IpcError>,
    pub folders: Vec<String>,
    /// Folders of the last project that no longer exist (m1-layout-persistence).
    #[cfg_attr(test, ts(optional))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub missing: Option<Vec<String>>,
}

/// Payload of `get_app_info` (docs/ROADMAP.md §IPC contract), plus the data-dir warnings the
/// UI shows until the status bar exists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(serde::Deserialize))]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub os: String,
    pub data_dir: String,
    pub data_dir_is_portable: bool,
    pub data_dir_warnings: Vec<String>,
    /// Whether the OS shows the save and close questions; false on Linux without zenity, where
    /// the front end asks them itself (xdg-portal-dialogs).
    pub native_questions: bool,
    /// Debug builds only (m1-terminal-panel, THINK decision 4): a line the front end types once
    /// into the terminal it shows at start, from `SEMOLA_E2E_TERMINAL_INPUT`, for the end-to-end
    /// check. Release builds never set it: the code reading the variable is not compiled there.
    #[cfg_attr(test, ts(optional))]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub e2e_terminal_input: Option<String>,
}

/// The variable naming the e2e line (debug builds only).
pub const E2E_TERMINAL_INPUT: &str = "SEMOLA_E2E_TERMINAL_INPUT";

/// The e2e line from the variable's value: an empty value is none.
pub fn e2e_input_from(value: Option<String>) -> Option<String> {
    value.filter(|v| !v.is_empty())
}

#[cfg(debug_assertions)]
fn e2e_terminal_input() -> Option<String> {
    e2e_input_from(std::env::var(E2E_TERMINAL_INPUT).ok())
}

/// Release builds: the variable is never read.
#[cfg(not(debug_assertions))]
fn e2e_terminal_input() -> Option<String> {
    None
}

/// Builds the `get_app_info` payload.
pub fn app_info(version: &str, os: &str, data_dir: &Resolved, native_questions: bool) -> AppInfo {
    AppInfo {
        version: version.to_string(),
        os: os.to_string(),
        data_dir: data_dir.path.display().to_string(),
        data_dir_is_portable: data_dir.is_portable(),
        data_dir_warnings: data_dir.warnings.clone(),
        native_questions,
        e2e_terminal_input: None,
    }
}

#[tauri::command]
pub fn get_app_info<R: tauri::Runtime>(
    app: tauri::AppHandle<R>,
    state: State<'_, Session>,
) -> AppInfo {
    let info = app_info(
        &app.package_info().version.to_string(),
        std::env::consts::OS,
        &state.data_dir,
        semola_dialogs::questions::native_questions(),
    );
    AppInfo {
        e2e_terminal_input: e2e_terminal_input(),
        ..info
    }
}

/// The files named on the command line, once (later calls get none).
#[tauri::command]
pub fn get_startup_files(handout: State<'_, StartupHandout>) -> Vec<String> {
    std::mem::take(&mut *handout.files.lock().unwrap_or_else(|e| e.into_inner()))
}

/// Puts the files named on the command line into the scope (the user named them, as with the
/// Open dialog) and returns their paths for the front end. A path that cannot be made canonical
/// is returned as given, so opening it shows the usual error.
pub fn startup_files(scope: &Scope, files: Vec<std::path::PathBuf>) -> Vec<String> {
    files
        .into_iter()
        .map(|file| match scope.allow(&file) {
            Ok(canonical) => canonical.display().to_string(),
            Err(_) => file.display().to_string(),
        })
        .collect()
}

/// Opens the command line's workspace file and folders (THINK decision 5): the workspace's
/// folders and the named folders become roots, the workspace file joins the scope.
pub fn startup_workspace(
    scope: &semola_files::Scope,
    paths: &startup::StartupPaths,
) -> StartupWorkspace {
    let mut out = StartupWorkspace::default();
    if let Some(file) = &paths.workspace {
        match scope
            .allow(file)
            .inspect(|f| scope.choose_workspace(f))
            .and_then(|f| semola_workspace::read_workspace(scope, &f))
        {
            Ok(ws) => {
                super::workspace::log_workspace_open(&ws, "cli");
                out.workspace = Some(ws);
            }
            Err(e) => out.error = Some(e),
        }
    }
    for folder in &paths.folders {
        if let Ok(root) = scope.add_root(folder) {
            logging::log_event(
                "explorer.root",
                serde_json::json!({"action": "add", "path": root.display().to_string(), "source": "cli"}),
            );
            out.folders.push(root.display().to_string());
        }
    }
    out
}

/// The workspace to show at start (later calls, of a page loaded again, get the open one): the one
/// the command line named, else the last project (m1-layout-persistence, THINK decisions 10 and 11). On a thread of
/// its own, so that a drive that does not answer holds neither the window nor the other commands.
#[tauri::command]
pub async fn get_startup_workspace<R: Runtime>(
    app: AppHandle<R>,
) -> Result<StartupWorkspace, IpcError> {
    let search = tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<Session>();
        let open = app.state::<OpenProject>();
        let handout = app.state::<StartupHandout>();
        // Held while the project is looked for: a page loaded again meanwhile waits for it.
        let mut named = handout.workspace.lock().unwrap_or_else(|e| e.into_inner());
        match named.take() {
            Some(named) => project_at_start(
                &state.data_dir.path,
                &state.scope,
                &open,
                &state.startup,
                named,
            ),
            None => project_shown_again(&state.scope, &open),
        }
    });
    search
        .await
        .map_err(|e| IpcError::new(IpcErrorCode::Internal, e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::{self, Source};
    use semola_core::ipc_error;
    use std::path::PathBuf;

    #[test]
    fn startup_files_enter_the_scope_and_missing_ones_are_kept() {
        let data = data_dir::test_support::TempDir::new("startup-data");
        let user = data_dir::test_support::TempDir::new("startup-user");
        let scope = Scope::new(data.path());
        let file = user.path().join("named.txt");
        std::fs::write(&file, "hi").unwrap();
        let missing = user.path().join("gone.txt");
        let named = startup_files(&scope, vec![file.clone(), missing.clone()]);
        let canonical = std::fs::canonicalize(&file).unwrap();
        assert_eq!(named[0], canonical.display().to_string());
        assert!(scope.check(&file).is_ok());
        // A missing file: in scope too (its parent exists), so opening it says "not found".
        assert!(named[1].ends_with("gone.txt"));
        let err = semola_files::read_file(
            &scope,
            &missing,
            None,
            Default::default(),
            &Default::default(),
        )
        .unwrap_err();
        assert_eq!(err.code, ipc_error::IpcErrorCode::NotFound);
    }

    #[test]
    fn startup_workspace_opens_the_workspace_file_and_the_folders() {
        let data = data_dir::test_support::TempDir::new("startup-ws-data");
        let user = data_dir::test_support::TempDir::new("startup-ws-user");
        for dir in ["a", "b", "c"] {
            std::fs::create_dir_all(user.path().join(dir)).unwrap();
        }
        std::fs::write(user.path().join("c/x.txt"), "x").unwrap();
        let file = user.path().join("two.semola-workspace");
        std::fs::write(
            &file,
            r#"{"folders": [{"path": "a"}, {"path": "b"}], "settings": {"k": 1}}"#,
        )
        .unwrap();
        let scope = Scope::new(data.path());
        let paths = startup::sort_startup_paths(vec![file.clone(), user.path().join("c")]);
        let opened = startup_workspace(&scope, &paths);
        let ws = opened.workspace.unwrap();
        assert_eq!(ws.folders.len(), 2);
        assert_eq!(ws.settings, serde_json::json!({"k": 1}));
        assert_eq!(opened.folders.len(), 1);
        assert!(opened.error.is_none());
        assert_eq!(scope.roots().len(), 3);
        assert!(scope.check(&user.path().join("c/x.txt")).is_ok());
        assert!(scope.check_workspace(&file).is_ok());
        // A broken workspace file: the error is handed to the front end, no folders added.
        std::fs::write(&file, "{").unwrap();
        let scope = Scope::new(data.path());
        let broken = startup_workspace(&scope, &paths);
        assert!(broken.workspace.is_none());
        assert_eq!(broken.error.unwrap().code, ipc_error::IpcErrorCode::Io);
        assert_eq!(scope.roots().len(), 1);
    }

    fn fallback() -> Resolved {
        Resolved {
            path: PathBuf::from("/home/u/.config/semola-code"),
            source: Source::OsFallback,
            warnings: vec![
                "Not portable: settings are stored in /home/u/.config/semola-code".into(),
            ],
        }
    }

    #[test]
    fn app_info_serializes_the_ipc_contract_in_camel_case() {
        let value = serde_json::to_value(app_info("0.0.0", "linux", &fallback(), false)).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "version": "0.0.0",
                "os": "linux",
                "dataDir": "/home/u/.config/semola-code",
                "dataDirIsPortable": false,
                "dataDirWarnings": ["Not portable: settings are stored in /home/u/.config/semola-code"],
                "nativeQuestions": false
            })
        );
    }

    #[test]
    fn the_e2e_terminal_line_is_read_only_in_debug_builds_and_never_empty() {
        assert_eq!(e2e_input_from(None), None);
        assert_eq!(e2e_input_from(Some(String::new())), None);
        assert_eq!(
            e2e_input_from(Some("echo x\r".into())),
            Some("echo x\r".into())
        );
        let info = AppInfo {
            e2e_terminal_input: Some("ls\r".into()),
            ..app_info("0.0.0", "linux", &fallback(), false)
        };
        let value = serde_json::to_value(info).unwrap();
        assert_eq!(value["e2eTerminalInput"], "ls\r");
        // Only this test touches the variable. Debug builds read it; release builds compile the
        // variant that never does.
        std::env::set_var(E2E_TERMINAL_INPUT, "pwd\r");
        let read = e2e_terminal_input();
        std::env::remove_var(E2E_TERMINAL_INPUT);
        if cfg!(debug_assertions) {
            assert_eq!(read, Some("pwd\r".into()));
        } else {
            assert_eq!(read, None);
        }
    }
}
