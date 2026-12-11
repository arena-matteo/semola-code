pub mod dialog;
pub mod files;
pub mod gateway;
pub mod large;
pub mod log_access;
pub mod log_plugin;
pub mod retention;
pub mod settings;
pub mod workspace;

use semola_core::data_dir::Resolved;
use semola_core::{content, data_dir, logging, startup, Session};
use serde_json::Value;
use tauri::Manager;

/// Title of the main window, shared with the front end's placeholder.
pub const APP_TITLE: &str = "Semola Code";

/// Label of the main window declared in tauri.conf.json.
pub const MAIN_WINDOW: &str = "main";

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
            let launch = logging::Session::new(
                &resolved.path,
                std::time::SystemTime::now(),
                std::process::id(),
            );
            let mut log_file = None;
            match app.handle().plugin(log_plugin::plugin(&launch, log_config.level)) {
                Ok(()) => {
                    log_file = Some(launch.file_path());
                    println!("semola: log file {}", launch.file_path().display());
                    logging::install_panic_hook();
                    logging::log_event(
                        "app.start",
                        serde_json::json!({
                            "version": app.package_info().version.to_string(),
                            "os": std::env::consts::OS,
                            "arch": std::env::consts::ARCH,
                            "pid": std::process::id(),
                            "launch": launch.id,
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
                        &launch.dir,
                        &launch.id,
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
            let cwd = std::env::current_dir().unwrap_or_default();
            let paths = startup::sort_startup_paths(startup::file_args(std::env::args_os(), &cwd));
            let session = Session::new(resolved, log_config, log_file, paths);
            let (scope, paths) = (&session.scope, &session.startup);
            let named = gateway::app::startup_files(scope, paths.files.clone());
            if !named.is_empty() || paths.workspace.is_some() || !paths.folders.is_empty() {
                logging::log_event(
                    "app.args",
                    serde_json::json!({
                        "files": named.len(),
                        "folders": paths.folders.len(),
                        "workspace": paths.workspace.is_some(),
                    }),
                );
            }
            let opened = gateway::app::startup_workspace(scope, paths);
            app.manage(session);
            app.manage(dialog::Guard::default());
            app.manage(large::Sessions::default());
            app.manage(gateway::app::StartupHandout {
                files: std::sync::Mutex::new(named),
                workspace: std::sync::Mutex::new(Some(opened)),
            });
            match app.get_webview_window(MAIN_WINDOW) {
                // Used by the launch smoke check (m0-tauri-scaffold S6) and later perf tooling.
                Some(_) => println!("semola: ready"),
                None => eprintln!("semola: main window missing"),
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            gateway::app::get_app_info,
            gateway::settings::read_settings,
            gateway::settings::write_settings,
            gateway::files::read_file,
            gateway::files::read_file_chunk,
            gateway::files::close_large_read,
            gateway::files::write_file,
            gateway::files::write_begin,
            gateway::files::write_chunk,
            gateway::files::write_commit,
            gateway::files::write_abort,
            gateway::app::get_startup_files,
            gateway::app::get_startup_workspace,
            gateway::workspace::list_dir,
            gateway::workspace::open_workspace,
            gateway::workspace::save_workspace,
            gateway::workspace::remove_root,
            gateway::workspace::close_workspace,
            gateway::dialogs::pick_open_file,
            gateway::dialogs::pick_folder,
            gateway::dialogs::pick_workspace_file,
            gateway::dialogs::pick_save_file,
            gateway::dialogs::confirm_save,
            gateway::dialogs::set_dirty,
            gateway::logs::log_content,
            gateway::logs::get_log_info,
            gateway::files::list_encodings,
            gateway::logs::open_logs_folder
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
