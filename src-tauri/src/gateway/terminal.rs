//! The integrated terminal's back end (m1-terminal-backend, THINK decision 2): the front end
//! starts a terminal in a workspace folder and gets its output on a Tauri [`Channel`]; it
//! writes, resizes, acknowledges what it has shown (flow control) and kills. The program is
//! always this system's default shell (`semola_pty::shell::system_shell`): the front end never
//! sends a program, arguments or command string. Every terminal ends when the main window
//! closes or the app exits.
//!
//! Logging (owner's decision D13): `terminal.*` events, and the input and output of each
//! terminal in `<data>/logs/terminal/<launch>-<id>.log` through the core's `TerminalLog`,
//! which hides input typed after a password prompt and redacts the rest.

use semola_core::content::{Clock, TerminalLog};
use semola_core::ipc_error::{IpcError, IpcErrorCode};
use semola_core::scope::Scope;
use semola_core::{logging, Session};
use semola_pty::shell::system_shell;
use semola_pty::{Output, SpawnOptions, TerminalId, Terminals};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, State};
use tauri_plugin_opener::OpenerExt;

type Log = Arc<Mutex<Option<TerminalLog>>>;

/// The running terminals and their logs.
pub struct TerminalState {
    terminals: Terminals,
    logs: Arc<Mutex<HashMap<TerminalId, Log>>>,
    /// The time at the start of each terminal-log line (the app passes the activity log's own).
    clock: Clock,
}

impl Default for TerminalState {
    /// With an empty time: for tests; the app uses [`TerminalState::new`].
    fn default() -> Self {
        TerminalState::new(String::new)
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

impl TerminalState {
    pub fn new(clock: Clock) -> Self {
        TerminalState {
            terminals: Terminals::default(),
            logs: Arc::default(),
            clock,
        }
    }

    /// Ends every terminal (window closed, app exit); logs how many were running.
    pub fn kill_all(&self, reason: &str) {
        let count = self.terminals.kill_all();
        if count > 0 {
            logging::log_event(
                "terminal.killAll",
                serde_json::json!({ "count": count, "reason": reason }),
            );
        }
    }

    fn log_of(&self, id: &str) -> Option<Log> {
        lock(&self.logs).get(id).cloned()
    }
}

fn to_ipc(e: semola_pty::Error) -> IpcError {
    match e {
        semola_pty::Error::NotFound => IpcError::new(IpcErrorCode::NotFound, e.to_string()),
        semola_pty::Error::Pty(m) => IpcError::new(IpcErrorCode::Pty, m),
    }
}

/// The user's home folder (`USERPROFILE` on Windows, `HOME` elsewhere), else the temp folder.
fn home() -> PathBuf {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(var)
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .unwrap_or_else(std::env::temp_dir)
}

/// Where a terminal starts: `cwd` when it is one of the workspace folders, else `home`.
/// The second value is what the log says (`root` or `home`), the third whether `cwd` was refused.
fn working_dir(scope: &Scope, cwd: Option<&str>, home: PathBuf) -> (PathBuf, &'static str, bool) {
    let Some(cwd) = cwd else {
        return (home, "home", false);
    };
    match scope.check(Path::new(cwd)) {
        Ok(p) if scope.roots().contains(&p) => (p, "root", false),
        _ => (home, "home", true),
    }
}

/// The terminal log of `id`, when this launch has an activity log.
fn open_log(session: &Session, id: &str, clock: Clock) -> Option<TerminalLog> {
    let file = session.log_file.as_ref()?;
    let (dir, launch) = (file.parent()?, file.file_stem()?.to_str()?);
    match TerminalLog::create(dir, launch, id, session.log.capture_content, clock) {
        Ok(log) => Some(log),
        Err(e) => {
            logging::log_event(
                "terminal.logError",
                serde_json::json!({ "id": id, "error": e.to_string() }),
            );
            None
        }
    }
}

/// Starts the default shell in `cwd` (a workspace folder, else the home folder) at `cols` ×
/// `rows`; its output goes to `on_event` until `{ kind: "exit" }`.
#[tauri::command]
pub fn terminal_spawn(
    session: State<'_, Session>,
    state: State<'_, TerminalState>,
    cwd: Option<String>,
    cols: u16,
    rows: u16,
    on_event: Channel<Output>,
) -> Result<TerminalId, IpcError> {
    let (dir, place, refused) = working_dir(&session.scope, cwd.as_deref(), home());
    if refused {
        logging::log_event("terminal.cwdRefused", serde_json::json!({}));
    }
    let shell = system_shell();
    let logs = Arc::clone(&state.logs);
    let clock = state.clock;
    let options = SpawnOptions {
        shell: shell.clone(),
        cwd: dir,
        cols,
        rows,
    };
    let spawned = state.terminals.spawn(options, |id| {
        let log: Log = Arc::new(Mutex::new(open_log(&session, id, clock)));
        lock(&logs).insert(id.to_string(), Arc::clone(&log));
        let id = id.to_string();
        move |output: Output| {
            match &output {
                Output::Data { data } => {
                    if let Some(log) = lock(&log).as_mut() {
                        let _ = log.output(data);
                    }
                }
                Output::Exit { code } => {
                    lock(&logs).remove(&id);
                    logging::log_event(
                        "terminal.exit",
                        serde_json::json!({ "id": id, "code": code }),
                    );
                }
            }
            // The window may be gone; the terminal ends with it anyway.
            let _ = on_event.send(output);
        }
    });
    match spawned {
        Ok(id) => {
            logging::log_event(
                "terminal.spawn",
                serde_json::json!({
                    "id": id,
                    "shell": shell.name(),
                    "args": shell.args,
                    "cwd": place,
                    "cols": cols,
                    "rows": rows,
                }),
            );
            Ok(id)
        }
        Err(e) => {
            logging::log_event(
                "terminal.spawn",
                serde_json::json!({ "shell": shell.name(), "error": e.to_string() }),
            );
            Err(to_ipc(e))
        }
    }
}

/// Writes typed input to terminal `id`.
#[tauri::command]
pub fn terminal_write(
    state: State<'_, TerminalState>,
    id: String,
    data: String,
) -> Result<(), IpcError> {
    state
        .terminals
        .write(&id, data.as_bytes())
        .map_err(to_ipc)?;
    if let Some(log) = state.log_of(&id) {
        if let Some(log) = lock(&log).as_mut() {
            let _ = log.input(&data);
        }
    }
    Ok(())
}

/// Sets the size of terminal `id`.
#[tauri::command]
pub fn terminal_resize(
    state: State<'_, TerminalState>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), IpcError> {
    state.terminals.resize(&id, cols, rows).map_err(to_ipc)
}

/// Notes `bytes` of terminal `id`'s output shown by the front end (flow control).
#[tauri::command]
pub fn terminal_ack(
    state: State<'_, TerminalState>,
    id: String,
    bytes: u64,
) -> Result<(), IpcError> {
    let bytes = usize::try_from(bytes).unwrap_or(usize::MAX);
    state.terminals.ack(&id, bytes).map_err(to_ipc)
}

/// Ends terminal `id`; its `{ kind: "exit" }` still follows on the channel.
#[tauri::command]
pub fn terminal_kill(state: State<'_, TerminalState>, id: String) -> Result<(), IpcError> {
    state.terminals.kill(&id).map_err(to_ipc)?;
    logging::log_event("terminal.kill", serde_json::json!({ "id": id }));
    Ok(())
}

/// The host of an `http` or `https` link, for the log; `None` for any other link (m1-terminal-panel,
/// THINK decision 2): at most 2048 characters, no spaces or control characters, a host.
fn link_host(url: &str) -> Option<String> {
    if url.len() > 2048 || url.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return None;
    }
    let lower = url.to_ascii_lowercase();
    let rest = lower
        .strip_prefix("https://")
        .or_else(|| lower.strip_prefix("http://"))?;
    let authority = rest.split(['/', '?', '#']).next().unwrap_or("");
    let host_port = authority.rsplit('@').next().unwrap_or("");
    let host = if let Some(v6) = host_port.strip_prefix('[') {
        v6.split(']').next().unwrap_or("")
    } else {
        host_port.split(':').next().unwrap_or("")
    };
    (!host.is_empty()).then(|| host.to_string())
}

/// Opens a link the terminal shows in the system browser: `http` and `https` only; the log
/// keeps the host, not the whole link.
#[tauri::command]
pub fn open_url<R: Runtime>(app: AppHandle<R>, url: String) -> Result<(), IpcError> {
    let Some(host) = link_host(&url) else {
        logging::log_event("terminal.link", serde_json::json!({ "refused": true }));
        return Err(IpcError::new(
            IpcErrorCode::PermissionDenied,
            "only http and https links open",
        ));
    };
    logging::log_event("terminal.link", serde_json::json!({ "host": host }));
    app.opener()
        .open_url(&url, None::<&str>)
        .map_err(|e| IpcError::new(IpcErrorCode::Io, e.to_string()))
}

/// The main window's events (the app passes only those): when it is gone, every terminal ends.
pub fn on_main_window_event<R: Runtime>(window: &tauri::Window<R>, event: &tauri::WindowEvent) {
    if matches!(event, tauri::WindowEvent::Destroyed) {
        if let Some(state) = window.try_state::<TerminalState>() {
            state.kill_all("windowClosed");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use semola_core::data_dir::test_support::TempDir;

    #[test]
    fn only_http_and_https_links_open_and_the_log_keeps_the_host() {
        for (url, host) in [
            ("https://example.com/a?b#c", "example.com"),
            ("HTTP://Example.COM:8080", "example.com"),
            ("https://user:secret@host.test/x", "host.test"),
            ("http://[::1]:3000/", "::1"),
        ] {
            assert_eq!(link_host(url).as_deref(), Some(host), "{url}");
        }
        for url in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "ftp://example.com",
            "https://",
            "https://exa mple.com",
            "https://example.com/\n",
            "mailto:a@b.c",
        ] {
            assert_eq!(link_host(url), None, "{url}");
        }
        assert_eq!(
            link_host(&format!("https://a.b/{}", "x".repeat(2048))),
            None
        );
    }

    #[test]
    fn a_terminal_starts_only_in_a_workspace_folder() {
        let data = TempDir::new("terminal-cwd");
        let root = data.path().join("project");
        let inside = root.join("src");
        std::fs::create_dir_all(&inside).unwrap();
        let scope = Scope::new(&data.path().join("data"));
        scope.add_root(&root).unwrap();
        let root = std::fs::canonicalize(&root).unwrap();
        let home = PathBuf::from("home-folder");
        let given = |p: &Path| p.display().to_string();

        assert_eq!(
            working_dir(&scope, Some(&given(&root)), home.clone()),
            (root.clone(), "root", false)
        );
        // A folder inside a root, a path outside every root, a missing one: home, refused.
        for cwd in [given(&inside), given(data.path()), "/no/such/folder".into()] {
            assert_eq!(
                working_dir(&scope, Some(&cwd), home.clone()),
                (home.clone(), "home", true),
                "{cwd}"
            );
        }
        assert_eq!(
            working_dir(&scope, None, home.clone()),
            (home, "home", false)
        );
    }

    #[test]
    fn the_terminal_log_sits_beside_this_launch_log_and_hides_passwords() {
        use semola_core::data_dir::{Resolved, Source};
        use semola_core::{content, startup};
        let data = TempDir::new("terminal-log");
        let logs = data.path().join("logs");
        let session = Session::new(
            Resolved {
                path: data.path().to_path_buf(),
                source: Source::Portable,
                warnings: vec![],
            },
            content::LogConfig::default(),
            Some(logs.join("semola-20261214-101500-abc-1.log")),
            startup::StartupPaths::default(),
        );
        let mut log = open_log(&session, "t3", String::new).expect("terminal log");
        assert_eq!(
            log.path(),
            logs.join("terminal")
                .join("semola-20261214-101500-abc-1-t3.log")
        );
        log.output("sudo ls\r\n[sudo] password for me: ").unwrap();
        log.input("hunter2-secret\r").unwrap();
        log.input("ls\r").unwrap();
        let text = std::fs::read_to_string(log.path()).unwrap();
        assert!(!text.contains("hunter2-secret"), "{text}");
        assert!(text.contains("IN \"ls\\r\""), "{text}");

        let no_log = Session::new(
            session.data_dir.clone(),
            content::LogConfig::default(),
            None,
            startup::StartupPaths::default(),
        );
        assert!(
            open_log(&no_log, "t4", String::new).is_none(),
            "no activity log, no terminal log"
        );
    }
}
