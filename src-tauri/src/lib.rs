#[macro_use]
pub mod gateway;
pub mod log_plugin;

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
    let (settings, read_error) = match semola_settings::read_settings(data_dir, "settings.json") {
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

/// Whether the main window starts with the system's title bar: `window.titleBarStyle` is
/// `native` in the user's settings (m1-title-bar, THINK decision 13). Anything else, a missing
/// file or an invalid value, is the app's own bar.
pub fn native_title_bar(settings: &Value) -> bool {
    settings.get("window.titleBarStyle").and_then(Value::as_str) == Some("native")
}

/// Creates the main window from its configuration (`create: false` in tauri.conf.json), with the
/// title bar of the setting: under KWin Wayland decorations must be chosen before the window is
/// shown. macOS keeps its configuration (native buttons over an overlay title bar). Its size, place
/// and state are those it was left with (m1-remember-session).
fn create_main_window(app: &tauri::App, data_dir: &std::path::Path) -> tauri::Result<()> {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW)
        .cloned()
        .expect("the main window is declared in tauri.conf.json");
    let settings = semola_settings::read_settings(data_dir, "settings.json").unwrap_or(Value::Null);
    let native = !cfg!(target_os = "macos") && native_title_bar(&settings);
    let hidden = gateway::window::restore(app, data_dir, &mut config, native);
    #[allow(unused_mut)]
    let mut builder = tauri::WebviewWindowBuilder::from_config(app.handle(), &config)?;
    #[cfg(not(target_os = "macos"))]
    {
        builder = builder.decorations(native);
    }
    let dev_server = app.config().build.dev_url.clone();
    let dev_server = dev_server.filter(|_| tauri::is_dev());
    #[cfg(windows)]
    let builder = builder.data_directory(
        app.path()
            .app_local_data_dir()?
            .join(gateway::page::webview2_folder(dev_server.is_some())),
    );
    let builder = gateway::page::keep_on_app(builder, dev_server);
    #[cfg(debug_assertions)]
    let builder =
        gateway::page::try_the_doors(builder, std::env::var(gateway::page::E2E_PAGE_LIMITS).ok());
    let window = builder.build()?;
    if let Some(state) = hidden {
        gateway::window::show(&window, state)?;
    }
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        // Used from Rust only (open_logs_folder); the capabilities give the web page no opener
        // permission (log_access tests).
        .plugin(tauri_plugin_opener::init())
        .on_window_event(|window, event| {
            gateway::dialogs::on_window_event(window, event);
            if window.label() == MAIN_WINDOW {
                gateway::terminal::on_main_window_event(window, event);
                gateway::window::on_main_window_event(window, event);
            }
        })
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
                    semola_dialogs::questions::log_backend();
                    let cleanup = semola_logs::retention::clean(
                        &launch.dir,
                        &launch.id,
                        std::time::SystemTime::now(),
                        semola_logs::retention::DEFAULT_LIMITS,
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
            app.manage(semola_dialogs::Guard::default());
            app.manage(semola_files::large::Sessions::default());
            app.manage(gateway::watch::WatchState::default());
            app.manage(gateway::terminal::TerminalState::new(log_plugin::local_now));
            app.manage(gateway::project::OpenProject::default());
            app.manage(gateway::app::StartupHandout {
                files: std::sync::Mutex::new(named),
                workspace: std::sync::Mutex::new(Some(opened)),
            });
            if let Err(e) = create_main_window(app, &app.state::<Session>().data_dir.path) {
                eprintln!("semola: main window not created: {e}");
            }
            match app.get_webview_window(MAIN_WINDOW) {
                // Used by the launch smoke check (m0-tauri-scaffold S6) and later perf tooling.
                Some(_) => println!("semola: ready"),
                None => eprintln!("semola: main window missing"),
            }
            Ok(())
        })
        .invoke_handler(invoke_handler!())
        .build(tauri::generate_context!())
        .expect("error while building Semola Code")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                if let Some(terminals) = app.try_state::<gateway::terminal::TerminalState>() {
                    terminals.kill_all("appExit");
                }
                if let Some(window) = app.try_state::<gateway::window::WindowMemory>() {
                    window.flush();
                }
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
        // Created by Rust with the title bar of the setting (m1-title-bar, THINK 13).
        assert_eq!(window["create"], false);
        let mac: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.macos.conf.json")).unwrap();
        assert_eq!(mac["app"]["windows"][0]["create"], false);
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

    #[test]
    fn the_title_bar_setting_picks_the_system_bar_only_when_native() {
        use serde_json::json;
        assert!(native_title_bar(&json!({"window.titleBarStyle": "native"})));
        assert!(!native_title_bar(
            &json!({"window.titleBarStyle": "custom"})
        ));
        assert!(!native_title_bar(
            &json!({"window.titleBarStyle": "Native"})
        ));
        assert!(!native_title_bar(&json!({"window.titleBarStyle": true})));
        assert!(!native_title_bar(&json!({})));
        assert!(!native_title_bar(&Value::Null));
    }
}
