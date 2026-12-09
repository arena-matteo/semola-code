pub mod content;
pub mod data_dir;
pub mod dialog;
pub mod encoding;
pub mod files;
pub mod fsutil;
pub mod ipc_error;
pub mod log_access;
pub mod logging;
pub mod redact;
pub mod retention;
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
    pub log: content::LogConfig,
    /// Paths `read_file`/`write_file` may touch.
    pub scope: files::Scope,
    /// Unsaved changes reported by the UI, checked when the window closes.
    pub guard: dialog::Guard,
    /// The file this launch's activity log writes (None when the log could not start).
    pub log_file: Option<std::path::PathBuf>,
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

/// Logs the outcome of a settings command, and the content on success.
fn log_settings_event(state: &AppState, name: &str, file: &str, result: Result<&Value, &IpcError>) {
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
fn read_settings(state: State<'_, AppState>, file: String) -> Result<Value, IpcError> {
    let result = settings::read_settings(&state.data_dir.path, &file);
    log_settings_event(&state, "settings.read", &file, result.as_ref());
    result
}

#[tauri::command]
fn write_settings(state: State<'_, AppState>, file: String, json: Value) -> Result<(), IpcError> {
    let result = settings::write_settings(&state.data_dir.path, &file, &json);
    log_settings_event(
        &state,
        "settings.write",
        &file,
        result.as_ref().map(|_| &json),
    );
    result
}

/// Fields of a `file.open`/`file.save` event: outcome, timing and, on error, the code.
fn file_event_fields(
    path: &str,
    started: std::time::Instant,
    error: Option<&IpcError>,
) -> serde_json::Map<String, Value> {
    let mut fields = serde_json::Map::new();
    fields.insert("path".into(), path.into());
    fields.insert(
        "outcome".into(),
        if error.is_some() { "error" } else { "ok" }.into(),
    );
    fields.insert("ms".into(), (started.elapsed().as_millis() as u64).into());
    if let Some(e) = error {
        fields.insert(
            "code".into(),
            serde_json::to_value(e.code).unwrap_or_default(),
        );
        fields.insert("error".into(), e.message.clone().into());
    }
    fields
}

fn log_file_event(name: &str, fields: serde_json::Map<String, Value>, failed: bool) {
    let line = logging::event(name, &Value::Object(fields));
    if failed {
        log::warn!(target: logging::EVENT_TARGET, "{line}");
    } else {
        log::info!(target: logging::EVENT_TARGET, "{line}");
    }
}

/// Reads a text file in scope (`file.open` event; the text goes to the content API).
#[tauri::command]
async fn read_file(
    state: State<'_, AppState>,
    path: String,
    encoding: Option<String>,
) -> Result<files::ReadResult, IpcError> {
    let started = std::time::Instant::now();
    let result = files::read_file(
        &state.scope,
        std::path::Path::new(&path),
        encoding.as_deref(),
    );
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    match &result {
        Ok(files::ReadResult::Text(t)) => {
            fields.insert("size".into(), t.size.into());
            fields.insert(
                "eol".into(),
                serde_json::to_value(t.eol).unwrap_or_default(),
            );
            fields.insert("bom".into(), t.had_bom.into());
            fields.insert("binary".into(), t.is_binary.into());
            fields.insert("encoding".into(), t.encoding.into());
            fields.insert("forced".into(), encoding.is_some().into());
            fields.insert("mixedEol".into(), t.mixed_eol.into());
            fields.insert("decodeErrors".into(), t.had_errors.into());
        }
        Ok(files::ReadResult::Large(l)) => {
            fields.insert("size".into(), l.size.into());
            fields.insert("largeFile".into(), true.into());
        }
        Err(_) => {}
    }
    log_file_event("file.open", fields, result.is_err());
    if let Ok(files::ReadResult::Text(t)) = &result {
        if !t.is_binary {
            content::log_content(&state.log, content::ContentKind::File, &path, &t.text);
        }
    }
    result
}

/// Saves editor text atomically (`file.save` event; the text goes to the content API).
#[tauri::command]
async fn write_file(
    state: State<'_, AppState>,
    path: String,
    text: String,
    encoding: String,
    bom: bool,
    eol: files::Eol,
) -> Result<files::WriteResult, IpcError> {
    let started = std::time::Instant::now();
    let result = files::write_file(
        &state.scope,
        std::path::Path::new(&path),
        &text,
        &encoding,
        bom,
        eol,
    );
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    if let Ok(w) = &result {
        fields.insert("size".into(), w.size.into());
        fields.insert("eol".into(), serde_json::to_value(eol).unwrap_or_default());
        fields.insert("bom".into(), bom.into());
    }
    fields.insert("encoding".into(), encoding.clone().into());
    log_file_event("file.save", fields, result.is_err());
    if result.is_ok() {
        content::log_content(&state.log, content::ContentKind::File, &path, &text);
    }
    result
}

/// The encodings the user can pick (WHATWG names, common ones first; m1-encoding-eol).
#[tauri::command]
fn list_encodings() -> Vec<&'static str> {
    encoding::encoding_names()
}

/// Where the logs are, this launch's file and the log settings in effect (m1-log-access).
#[tauri::command]
fn get_log_info(state: State<'_, AppState>) -> log_access::LogInfo {
    log_access::log_info(&state.data_dir.path, state.log_file.as_deref(), &state.log)
}

/// Opens `<data>/logs` in the OS file manager (no arguments: the path is fixed here).
#[tauri::command]
fn open_logs_folder(app: tauri::AppHandle, state: State<'_, AppState>) -> Result<(), IpcError> {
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
fn log_content(
    state: State<'_, AppState>,
    kind: content::ContentKind,
    source: String,
    text: String,
) {
    content::log_content(&state.log, kind, &source, &text);
}

/// Logging options: `settings.json`, then `SEMOLA_LOG`, then `--log-level`.
fn startup_log_config(data_dir: &std::path::Path) -> content::LogConfig {
    let (settings, read_error) = match settings::read_settings(data_dir, "settings.json") {
        Ok(v) => (v, None),
        Err(e) => (Value::Null, Some(e)),
    };
    let env = std::env::var(content::LEVEL_ENV_VAR).ok();
    let cli = content::cli_option(std::env::args_os(), content::LEVEL_CLI_OPTION);
    let mut config = content::config_from(&settings, env.as_deref(), cli.as_deref());
    if let Some(e) = read_error {
        config.warnings.insert(
            0,
            format!("settings.json not read ({e}); logging defaults used"),
        );
    }
    config
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Used from Rust only (open_logs_folder); the capabilities give the web page no opener
        // permission (log_access tests).
        .plugin(tauri_plugin_opener::init())
        .on_window_event(dialog::on_window_event)
        .setup(|app| {
            // Resolved before the window is used, so commands always find the state.
            let resolved = data_dir::resolve_from_env(app.path().config_dir().ok())?;
            for line in startup_lines(&resolved) {
                println!("{line}");
            }
            let log_config = startup_log_config(&resolved.path);
            let session = logging::Session::new(
                &resolved.path,
                std::time::SystemTime::now(),
                std::process::id(),
            );
            let mut log_file = None;
            match app.handle().plugin(logging::plugin(&session, log_config.level)) {
                Ok(()) => {
                    log_file = Some(session.file_path());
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
                            "logLevel": log_config.level.to_string().to_lowercase(),
                            "captureContent": log_config.capture_content,
                        }),
                    );
                    for warning in &log_config.warnings {
                        log::warn!(target: logging::EVENT_TARGET, "{}", logging::event("log.config", &serde_json::json!({ "warning": warning })));
                    }
                    content::log_environment(&log_config);
                    let cleanup = retention::clean(
                        &session.dir,
                        &session.id,
                        std::time::SystemTime::now(),
                        retention::DEFAULT_LIMITS,
                    );
                    if !cleanup.removed.is_empty() || !cleanup.errors.is_empty() {
                        let names: Vec<String> = cleanup
                            .removed
                            .iter()
                            .filter_map(|p| p.file_name().map(|n| n.to_string_lossy().into_owned()))
                            .collect();
                        logging::log_event(
                            "log.retention",
                            serde_json::json!({
                                "removed": names,
                                "freedBytes": cleanup.freed_bytes,
                                "errors": cleanup.errors,
                            }),
                        );
                    }
                }
                Err(e) => eprintln!("semola: warning: activity log disabled: {e}"),
            }
            let scope = files::Scope::new(&resolved.path);
            app.manage(AppState {
                data_dir: resolved,
                log: log_config,
                scope,
                guard: dialog::Guard::default(),
                log_file,
            });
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
            write_settings,
            read_file,
            write_file,
            dialog::pick_open_file,
            dialog::pick_save_file,
            dialog::confirm_save,
            dialog::set_dirty,
            log_content,
            get_log_info,
            list_encodings,
            open_logs_folder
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
