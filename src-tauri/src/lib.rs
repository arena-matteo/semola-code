pub mod content;
pub mod data_dir;
pub mod dialog;
pub mod encoding;
pub mod files;
pub mod fsutil;
pub mod ipc_error;
pub mod large;
pub mod log_access;
pub mod logging;
pub mod redact;
pub mod retention;
pub mod settings;
pub mod workspace;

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
    /// Chunked reads and saves of large files (m1-large-file-mode).
    pub large: large::Sessions,
    /// Files named on the command line, handed out once by `get_startup_files`.
    pub startup_files: std::sync::Mutex<Vec<String>>,
    /// The workspace file and folders named on the command line, handed out once by
    /// `get_startup_workspace` (m1-explorer-multiroot).
    pub startup_workspace: std::sync::Mutex<Option<StartupWorkspace>>,
}

/// What the command line asked to open besides files: a workspace file (read, or the error
/// reading it) and folders, already workspace folders.
#[derive(Debug, Clone, PartialEq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct StartupWorkspace {
    pub workspace: Option<workspace::Workspace>,
    pub error: Option<IpcError>,
    pub folders: Vec<String>,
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

/// Reads a text file in scope (`file.open` event; the text goes to the content API). Above
/// the large-file threshold only a chunked read is opened (`read_file_chunk`); above the
/// maximum nothing is read (m1-large-file-mode).
#[tauri::command]
async fn read_file(
    state: State<'_, AppState>,
    path: String,
    encoding: Option<String>,
    limits: Option<large::Limits>,
) -> Result<files::ReadResult, IpcError> {
    let started = std::time::Instant::now();
    let result = files::read_file(
        &state.scope,
        std::path::Path::new(&path),
        encoding.as_deref(),
        limits.unwrap_or_default(),
        &state.large,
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
            fields.insert("mode".into(), "large".into());
            fields.insert("size".into(), l.size.into());
            fields.insert("bom".into(), l.had_bom.into());
            fields.insert("binary".into(), l.is_binary.into());
            fields.insert("encoding".into(), l.encoding.into());
            fields.insert("forced".into(), encoding.is_some().into());
        }
        Ok(files::ReadResult::TooLarge(t)) => {
            fields.insert("size".into(), t.size.into());
            fields.insert("tooLarge".into(), true.into());
            fields.insert("limit".into(), t.limit.into());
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

fn no_session(id: u64) -> IpcError {
    IpcError::new(
        ipc_error::IpcErrorCode::Internal,
        format!("no open large-file session {id}"),
    )
}

/// The next chunk of a large file opened by `read_file`; the session ends with the last one.
/// Only the first chunk goes to the content API (its 1 MB cap applies).
#[tauri::command]
async fn read_file_chunk(state: State<'_, AppState>, id: u64) -> Result<large::Chunk, IpcError> {
    let mut reader = state
        .large
        .reads
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id)
        .ok_or_else(|| no_session(id))?;
    let chunk = reader
        .next_chunk(large::CHUNK_BYTES)
        .map_err(|e| IpcError::from_io(&e, std::path::Path::new(&reader.source)))?;
    if reader.chunks == 1 {
        content::log_content(
            &state.log,
            content::ContentKind::File,
            &reader.source,
            &chunk.text,
        );
    }
    if !chunk.done {
        state
            .large
            .reads
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, reader);
    }
    Ok(chunk)
}

/// Drops an unfinished chunked read (the tab was closed while loading).
#[tauri::command]
fn close_large_read(state: State<'_, AppState>, id: u64) {
    state
        .large
        .reads
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
}

/// Starts a chunked save of a large document into a temporary file beside `path`.
#[tauri::command]
async fn write_begin(
    state: State<'_, AppState>,
    path: String,
    encoding: String,
    bom: bool,
    eol: files::Eol,
) -> Result<u64, IpcError> {
    let target = state.scope.check(std::path::Path::new(&path))?;
    let encoding = files::encoding_for(&encoding, &target)?;
    if target.is_dir() {
        return Err(IpcError::new(ipc_error::IpcErrorCode::Io, "is a directory").with_path(&target));
    }
    let id = state.large.next_id();
    let writer = large::LargeWriter::begin(&target, encoding, bom, eol, &id.to_string(), &path)
        .map_err(|e| IpcError::from_io(&e, &target))?;
    state
        .large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id, writer);
    Ok(id)
}

fn save_fields(
    writer: &large::LargeWriter,
    error: Option<&IpcError>,
) -> serde_json::Map<String, Value> {
    let mut fields = file_event_fields(&writer.source, writer.started, error);
    fields.insert("mode".into(), "large".into());
    fields.insert("chunks".into(), writer.chunks.into());
    fields.insert("encoding".into(), writer.encoding.name().into());
    fields.insert("bom".into(), writer.bom.into());
    fields.insert(
        "eol".into(),
        serde_json::to_value(writer.eol).unwrap_or_default(),
    );
    fields
}

fn write_error(writer: &large::LargeWriter, error: large::WriteError) -> IpcError {
    let path = std::path::Path::new(&writer.source);
    match error {
        large::WriteError::Io(e) => IpcError::from_io(&e, path),
        large::WriteError::Unmappable(u) => IpcError::new(
            ipc_error::IpcErrorCode::Encoding,
            format!("{u} in {}", writer.encoding.name()),
        )
        .with_path(path),
    }
}

/// Writes one chunk of LF text. On an error the save is dropped (the file stays as it was) and
/// `file.save` is logged as failed. Only the first chunk goes to the content API.
#[tauri::command]
async fn write_chunk(state: State<'_, AppState>, id: u64, text: String) -> Result<(), IpcError> {
    let mut writer = state
        .large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id)
        .ok_or_else(|| no_session(id))?;
    if let Err(e) = writer.write(&text) {
        let error = write_error(&writer, e);
        log_file_event("file.save", save_fields(&writer, Some(&error)), true);
        return Err(error);
    }
    if writer.chunks == 1 {
        content::log_content(
            &state.log,
            content::ContentKind::File,
            &writer.source,
            &text,
        );
    }
    state
        .large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .insert(id, writer);
    Ok(())
}

/// Finishes a chunked save: the temporary file replaces the target (`file.save` event).
#[tauri::command]
async fn write_commit(state: State<'_, AppState>, id: u64) -> Result<files::WriteResult, IpcError> {
    let writer = state
        .large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id)
        .ok_or_else(|| no_session(id))?;
    let mut fields = save_fields(&writer, None);
    let source = writer.source.clone();
    let path = std::path::PathBuf::from(&source);
    let started = writer.started;
    let encoding = writer.encoding;
    let result = match writer.commit() {
        Ok(size) => std::fs::metadata(&path)
            .map(|meta| files::WriteResult {
                size,
                mtime: meta
                    .modified()
                    .ok()
                    .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                    .map_or(0, |d| d.as_millis() as u64),
            })
            .map_err(|e| IpcError::from_io(&e, &path)),
        Err(large::WriteError::Io(e)) => Err(IpcError::from_io(&e, &path)),
        Err(large::WriteError::Unmappable(u)) => Err(IpcError::new(
            ipc_error::IpcErrorCode::Encoding,
            format!("{u} in {}", encoding.name()),
        )
        .with_path(&path)),
    };
    let base = file_event_fields(&source, started, result.as_ref().err());
    fields.extend(base);
    if let Ok(w) = &result {
        fields.insert("size".into(), w.size.into());
    }
    log_file_event("file.save", fields, result.is_err());
    result
}

/// Drops an unfinished chunked save; the target stays as it was.
#[tauri::command]
fn write_abort(state: State<'_, AppState>, id: u64) {
    state
        .large
        .writes
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .remove(&id);
}

/// The files named on the command line, once (later calls get none).
#[tauri::command]
fn get_startup_files(state: State<'_, AppState>) -> Vec<String> {
    std::mem::take(
        &mut *state
            .startup_files
            .lock()
            .unwrap_or_else(|e| e.into_inner()),
    )
}

/// Puts the files named on the command line into the scope (the user named them, as with the
/// Open dialog) and returns their paths for the front end. A path that cannot be made canonical
/// is returned as given, so opening it shows the usual error.
pub fn startup_files(scope: &files::Scope, files: Vec<std::path::PathBuf>) -> Vec<String> {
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
    scope: &files::Scope,
    paths: &workspace::StartupPaths,
) -> StartupWorkspace {
    let mut out = StartupWorkspace::default();
    if let Some(file) = &paths.workspace {
        match scope
            .allow(file)
            .and_then(|f| workspace::read_workspace(scope, &f))
        {
            Ok(ws) => {
                log_workspace_open(&ws, "cli");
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

fn log_workspace_open(ws: &workspace::Workspace, source: &str) {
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

/// The command line's workspace and folders, once (later calls get an empty answer).
#[tauri::command]
fn get_startup_workspace(state: State<'_, AppState>) -> StartupWorkspace {
    state
        .startup_workspace
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take()
        .unwrap_or_default()
}

/// One level of a workspace folder for the explorer (`explorer.list`).
#[tauri::command]
async fn list_dir(
    state: State<'_, AppState>,
    path: String,
) -> Result<workspace::Listing, IpcError> {
    let started = std::time::Instant::now();
    let result = workspace::list_dir(&state.scope, std::path::Path::new(&path));
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    if let Ok(listing) = &result {
        fields.insert("entries".into(), listing.entries.len().into());
        fields.insert("skipped".into(), listing.skipped.into());
    }
    log_file_event("explorer.list", fields, result.is_err());
    result
}

/// Opens a workspace file in scope (picked, or the open one again after an edit): its folders
/// replace the current workspace folders (`workspace.open`).
#[tauri::command]
async fn open_workspace(
    state: State<'_, AppState>,
    path: String,
    source: Option<String>,
) -> Result<workspace::Workspace, IpcError> {
    let file = state.scope.check(std::path::Path::new(&path))?;
    // Read first, so a broken file leaves the current folders alone.
    let text = std::fs::read_to_string(&file).map_err(|e| IpcError::from_io(&e, &file))?;
    workspace::parse_workspace(&file, &text)?;
    state.scope.clear_roots();
    let ws = workspace::read_workspace(&state.scope, &file)?;
    log_workspace_open(&ws, source.as_deref().unwrap_or("dialog"));
    Ok(ws)
}

/// Writes a workspace file in scope; its folders must be the open ones (`workspace.save`).
#[tauri::command]
async fn save_workspace(
    state: State<'_, AppState>,
    path: String,
    json: Value,
) -> Result<(), IpcError> {
    let started = std::time::Instant::now();
    let result = workspace::write_workspace(&state.scope, std::path::Path::new(&path), &json);
    let mut fields = file_event_fields(&path, started, result.as_ref().err());
    let folders = json
        .get("folders")
        .and_then(Value::as_array)
        .map_or(0, |f| f.len());
    fields.insert("folders".into(), folders.into());
    log_file_event("workspace.save", fields, result.is_err());
    result
}

/// Removes a workspace folder from the scope (files opened from it stay reachable).
#[tauri::command]
fn remove_root(state: State<'_, AppState>, path: String) -> bool {
    let removed = state.scope.remove_root(std::path::Path::new(&path));
    logging::log_event(
        "explorer.root",
        serde_json::json!({"action": "remove", "path": path, "removed": removed}),
    );
    removed
}

/// Closes the workspace: no workspace folders any more.
#[tauri::command]
fn close_workspace(state: State<'_, AppState>) {
    state.scope.clear_roots();
    logging::log_event("workspace.close", Value::Null);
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
            let cwd = std::env::current_dir().unwrap_or_default();
            let paths =
                workspace::sort_startup_paths(large::file_args(std::env::args_os(), &cwd));
            let named = startup_files(&scope, paths.files.clone());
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
            let opened = startup_workspace(&scope, &paths);
            app.manage(AppState {
                data_dir: resolved,
                log: log_config,
                scope,
                guard: dialog::Guard::default(),
                log_file,
                large: large::Sessions::default(),
                startup_files: std::sync::Mutex::new(named),
                startup_workspace: std::sync::Mutex::new(Some(opened)),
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
            read_file_chunk,
            close_large_read,
            write_file,
            write_begin,
            write_chunk,
            write_commit,
            write_abort,
            get_startup_files,
            get_startup_workspace,
            list_dir,
            open_workspace,
            save_workspace,
            remove_root,
            close_workspace,
            dialog::pick_open_file,
            dialog::pick_folder,
            dialog::pick_workspace_file,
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

    #[test]
    fn startup_files_enter_the_scope_and_missing_ones_are_kept() {
        let data = data_dir::test_support::TempDir::new("startup-data");
        let user = data_dir::test_support::TempDir::new("startup-user");
        let scope = files::Scope::new(data.path());
        let file = user.path().join("named.txt");
        std::fs::write(&file, "hi").unwrap();
        let missing = user.path().join("gone.txt");
        let named = startup_files(&scope, vec![file.clone(), missing.clone()]);
        let canonical = std::fs::canonicalize(&file).unwrap();
        assert_eq!(named[0], canonical.display().to_string());
        assert!(scope.check(&file).is_ok());
        // A missing file: in scope too (its parent exists), so opening it says "not found".
        assert!(named[1].ends_with("gone.txt"));
        let err = files::read_file(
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
        let scope = files::Scope::new(data.path());
        let paths = workspace::sort_startup_paths(vec![file.clone(), user.path().join("c")]);
        let opened = startup_workspace(&scope, &paths);
        let ws = opened.workspace.unwrap();
        assert_eq!(ws.folders.len(), 2);
        assert_eq!(ws.settings, serde_json::json!({"k": 1}));
        assert_eq!(opened.folders.len(), 1);
        assert!(opened.error.is_none());
        assert_eq!(scope.roots().len(), 3);
        assert!(scope.check(&user.path().join("c/x.txt")).is_ok());
        assert!(scope.check(&file).is_ok());
        // A broken workspace file: the error is handed to the front end, no folders added.
        std::fs::write(&file, "{").unwrap();
        let scope = files::Scope::new(data.path());
        let broken = startup_workspace(&scope, &paths);
        assert!(broken.workspace.is_none());
        assert_eq!(broken.error.unwrap().code, ipc_error::IpcErrorCode::Io);
        assert_eq!(scope.roots().len(), 1);
    }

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
