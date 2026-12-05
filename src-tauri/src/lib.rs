pub mod data_dir;
pub mod ipc_error;
pub mod logging;
pub mod redact;
pub mod settings;

use data_dir::Resolved;
use ipc_error::IpcError;
use serde::Serialize;
use serde_json::Value;
use tauri::{Manager, State};

/// Title of the main window, shared with the front end's placeholder.
pub const APP_TITLE: &str = "Semola Code";

/// Label of the main window declared in tauri.conf.json.
pub const MAIN_WINDOW: &str = "main";

/// State shared by the IPC commands.
pub struct AppState {
    pub data_dir: Resolved,
}

/// Payload of `get_app_info` (docs/ROADMAP.md §IPC contract), plus the data-dir warnings the
/// UI shows until the status bar exists.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    pub version: String,
    pub os: String,
    pub data_dir: String,
    pub data_dir_is_portable: bool,
    pub data_dir_warnings: Vec<String>,
}

/// Builds the `get_app_info` payload.
pub fn app_info(version: &str, os: &str, data_dir: &Resolved) -> AppInfo {
    AppInfo {
        version: version.to_string(),
        os: os.to_string(),
        data_dir: data_dir.path.display().to_string(),
        data_dir_is_portable: data_dir.is_portable(),
        data_dir_warnings: data_dir.warnings.clone(),
    }
}

/// Startup lines printed for the launch smoke checks (until the activity log exists).
pub fn startup_lines(data_dir: &Resolved) -> Vec<String> {
    let kind = if data_dir.is_portable() {
        "portable"
    } else {
        "fallback"
    };
    let mut lines = vec![format!(
        "semola: data dir {} ({kind})",
        data_dir.path.display()
    )];
    lines.extend(
        data_dir
            .warnings
            .iter()
            .map(|w| format!("semola: warning: {w}")),
    );
    lines
}

#[tauri::command]
fn get_app_info(app: tauri::AppHandle, state: State<'_, AppState>) -> AppInfo {
    app_info(
        &app.package_info().version.to_string(),
        std::env::consts::OS,
        &state.data_dir,
    )
}

#[tauri::command]
fn read_settings(state: State<'_, AppState>, file: String) -> Result<Value, IpcError> {
    settings::read_settings(&state.data_dir.path, &file)
}

#[tauri::command]
fn write_settings(state: State<'_, AppState>, file: String, json: Value) -> Result<(), IpcError> {
    settings::write_settings(&state.data_dir.path, &file, &json)
}

pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            // Resolved before the window is used, so commands always find the state.
            let resolved = data_dir::resolve_from_env(app.path().config_dir().ok())?;
            for line in startup_lines(&resolved) {
                println!("{line}");
            }
            let session = logging::Session::new(
                &resolved.path,
                std::time::SystemTime::now(),
                std::process::id(),
            );
            match app.handle().plugin(logging::plugin(&session)) {
                Ok(()) => {
                    println!("semola: log file {}", session.file_path().display());
                    logging::install_panic_hook();
                    logging::log_event(
                        "app.start",
                        serde_json::json!({
                            "version": app.package_info().version.to_string(),
                            "os": std::env::consts::OS,
                            "arch": std::env::consts::ARCH,
                            "pid": std::process::id(),
                            "launch": session.id,
                            "dataDir": resolved.path.display().to_string(),
                            "portable": resolved.is_portable(),
                            "dataDirWarnings": resolved.warnings,
                        }),
                    );
                }
                Err(e) => eprintln!("semola: warning: activity log disabled: {e}"),
            }
            app.manage(AppState { data_dir: resolved });
            match app.get_webview_window(MAIN_WINDOW) {
                // Used by the launch smoke check (m0-tauri-scaffold S6) and later perf tooling.
                Some(_) => println!("semola: ready"),
                None => eprintln!("semola: main window missing"),
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_app_info,
            read_settings,
            write_settings
        ])
        .build(tauri::generate_context!())
        .expect("error while building Semola Code")
        .run(|_app, event| {
            if let tauri::RunEvent::Exit = event {
                logging::log_event("app.exit", serde_json::json!({}));
                log::logger().flush();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use data_dir::Source;
    use std::path::PathBuf;

    /// The constants must match the window declared in tauri.conf.json.
    #[test]
    fn app_title_and_window_label_match_tauri_conf() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json"))
            .expect("valid tauri.conf.json");
        let window = &conf["app"]["windows"][0];
        assert_eq!(window["label"], MAIN_WINDOW);
        assert_eq!(window["title"], APP_TITLE);
        assert_eq!(conf["productName"], APP_TITLE);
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
        let value = serde_json::to_value(app_info("0.0.0", "linux", &fallback())).unwrap();
        assert_eq!(
            value,
            serde_json::json!({
                "version": "0.0.0",
                "os": "linux",
                "dataDir": "/home/u/.config/semola-code",
                "dataDirIsPortable": false,
                "dataDirWarnings": ["Not portable: settings are stored in /home/u/.config/semola-code"]
            })
        );
    }

    #[test]
    fn startup_lines_name_the_data_dir_kind_and_warnings() {
        let portable = Resolved {
            path: PathBuf::from("/opt/semola/data"),
            source: Source::Portable,
            warnings: vec![],
        };
        assert_eq!(
            startup_lines(&portable),
            vec!["semola: data dir /opt/semola/data (portable)"]
        );
        let lines = startup_lines(&fallback());
        assert_eq!(
            lines[0],
            "semola: data dir /home/u/.config/semola-code (fallback)"
        );
        assert!(lines[1].starts_with("semola: warning: Not portable"));
    }
}
