//! Contract test (ADR-0002, docs/ARCHITECTURE.md §Test levels): every command in
//! [`super::bindings::commands`] is called by name through the real IPC layer of a mock app
//! that registers the app's own handler list (`invoke_handler!`) and states, with arguments
//! shaped as the front end sends them. The answer must deserialize into the command's result
//! type, or be an `IpcError`. The commands that open an OS dialog cannot run headless: they are
//! called with a wrong argument and must answer with an argument error naming them, which
//! proves they are registered under that name. Test builds only.

use super::app::StartupHandout;
use super::bindings;
use semola_core::data_dir::test_support::TempDir;
use semola_core::data_dir::{Resolved, Source};
use semola_core::ipc_error::IpcErrorCode;
use semola_core::{content, startup, Session};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::BTreeSet;
use tauri::ipc::{CallbackFn, InvokeBody};
use tauri::test::{get_ipc_response, mock_builder, mock_context, noop_assets, MockRuntime};
use tauri::webview::InvokeRequest;
use tauri::{Manager, WebviewWindow};
use ts_rs::TS;

/// `IpcError` as it travels (the core type is serialize-only).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct WireError {
    code: String,
    message: String,
    path: Option<String>,
}

/// `StartupWorkspace` as it travels (it holds an `IpcError`).
#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
#[allow(dead_code)]
struct WireStartupWorkspace {
    workspace: Option<semola_workspace::Workspace>,
    error: Option<WireError>,
    folders: Vec<String>,
}

struct Harness {
    _data: TempDir,
    data: std::path::PathBuf,
    webview: WebviewWindow<MockRuntime>,
    called: BTreeSet<&'static str>,
}

impl Harness {
    fn new() -> Self {
        let data = TempDir::new("contract");
        let path = std::fs::canonicalize(data.path()).unwrap();
        let session = Session::new(
            Resolved {
                path: path.clone(),
                source: Source::Portable,
                warnings: vec![],
            },
            content::LogConfig::default(),
            None,
            startup::StartupPaths::default(),
        );
        let app = mock_builder()
            .manage(session)
            .manage(semola_dialogs::Guard::default())
            .manage(semola_files::large::Sessions::default())
            .manage(super::watch::WatchState::default())
            .manage(super::terminal::TerminalState::default())
            .manage(StartupHandout::default())
            .manage(super::project::OpenProject::default())
            .invoke_handler(invoke_handler!())
            .build(mock_context(noop_assets()))
            .expect("mock app");
        let webview = tauri::WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .expect("mock webview");
        Harness {
            _data: data,
            data: path,
            webview,
            called: BTreeSet::new(),
        }
    }

    fn invoke(&mut self, name: &'static str, args: Value) -> Result<String, Value> {
        self.called.insert(name);
        let url = if cfg!(windows) {
            "http://tauri.localhost"
        } else {
            "tauri://localhost"
        };
        get_ipc_response(
            &self.webview,
            InvokeRequest {
                cmd: name.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: url.parse().unwrap(),
                body: InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: tauri::test::INVOKE_KEY.to_string(),
            },
        )
        .map(|body| body.deserialize::<Value>().unwrap().to_string())
    }

    /// Calls `name` and parses its answer as `T` (leaked, for the `&'static str` fields).
    fn ok<T: Deserialize<'static>>(&mut self, name: &'static str, args: Value) -> T {
        match self.invoke(name, args) {
            Ok(json) => serde_json::from_str::<T>(Box::leak(json.into_boxed_str()))
                .unwrap_or_else(|e| panic!("{name}: answer does not match its type: {e}")),
            Err(e) => panic!("{name}: expected a result, got {e}"),
        }
    }

    /// Calls `name` and expects an `IpcError` with `code`.
    fn err(&mut self, name: &'static str, args: Value, code: IpcErrorCode) {
        let error = match self.invoke(name, args) {
            Ok(json) => panic!("{name}: expected an IpcError, got {json}"),
            Err(e) => serde_json::from_value::<WireError>(e)
                .unwrap_or_else(|e| panic!("{name}: error is not an IpcError: {e}")),
        };
        let codes = <IpcErrorCode as TS>::inline(&bindings::config());
        assert!(
            codes.contains(&format!("\"{}\"", error.code)),
            "{name}: {error:?}"
        );
        assert_eq!(
            serde_json::to_value(code).unwrap(),
            json!(error.code),
            "{name}: {}",
            error.message
        );
    }

    /// Calls an OS-dialog command with a wrong argument: an argument error naming the command,
    /// not "command not found".
    fn registered(&mut self, name: &'static str, wrong: Value) {
        let message = match self.invoke(name, wrong) {
            Ok(json) => panic!("{name}: a wrong argument was accepted: {json}"),
            Err(e) => e.to_string(),
        };
        assert!(
            message.contains("invalid args") && message.contains(name),
            "{name}: {message}"
        );
    }

    fn file(&self, name: &str, text: &str) -> String {
        let path = self.data.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path.display().to_string()
    }
}

#[test]
fn contract_every_command_answers_with_its_declared_type() {
    let mut h = Harness::new();

    let info: super::app::AppInfo = h.ok("get_app_info", json!({}));
    assert_eq!(info.data_dir, h.data.display().to_string());

    let _: Value = h.ok("read_settings", json!({ "file": "settings.json" }));
    let () = h.ok(
        "write_settings",
        json!({ "file": "settings.json", "json": { "ui.colorScheme": "dark" } }),
    );
    let settings: Value = h.ok("read_settings", json!({ "file": "settings.json" }));
    assert_eq!(settings["ui.colorScheme"], "dark");
    h.err(
        "read_settings",
        json!({ "file": "../x.json" }),
        IpcErrorCode::OutOfScope,
    );
    // m1-layout-persistence: the state of a workspace, by section.
    let none: Value = h.ok(
        "read_workspace_state",
        json!({ "file": null, "folders": [] }),
    );
    assert_eq!(none, json!({}));
    let () = h.ok(
        "write_workspace_state",
        json!({ "folders": ["/a", "/b"], "section": "layout", "json": { "x": 1 } }),
    );
    let kept: Value = h.ok("read_workspace_state", json!({ "folders": ["/b", "/a"] }));
    assert_eq!(kept["layout"], json!({ "x": 1 }));
    h.err(
        "write_workspace_state",
        json!({ "folders": [], "section": "other", "json": {} }),
        IpcErrorCode::OutOfScope,
    );
    // m1-remember-session: what the app remembers of its last use, by section.
    let none: Value = h.ok("read_session", json!({}));
    assert_eq!(none, json!({}));
    let () = h.ok(
        "write_session",
        json!({ "section": "epoch", "json": { "epoch": "0" } }),
    );
    let kept: Value = h.ok("read_session", json!({}));
    assert_eq!(kept["epoch"], json!({ "epoch": "0" }));
    h.err(
        "write_session",
        json!({ "section": "layout", "json": {} }),
        IpcErrorCode::OutOfScope,
    );
    // The front end cannot write the files of the last project and of the window.
    h.err(
        "write_file",
        json!({ "path": h.data.join("window.json"), "text": "{}", "encoding": "UTF-8", "bom": false, "eol": "lf" }),
        IpcErrorCode::OutOfScope,
    );
    h.err(
        "write_file",
        json!({ "path": h.data.join("recent.json"), "text": "{}", "encoding": "UTF-8", "bom": false, "eol": "lf" }),
        IpcErrorCode::OutOfScope,
    );
    // m1-themes: the user's themes folder, read-only.
    h.file("themes/mine-dark.json", "{ \"type\": \"dark\", // mine\n }");
    h.file("themes/broken.json", "{");
    let themes: semola_settings::UserThemes = h.ok("list_user_themes", json!({}));
    assert_eq!(themes.themes.len(), 1);
    assert_eq!(themes.themes[0].json["type"], "dark");
    assert_eq!(themes.errors.len(), 1);
    // m1-syntax-palettes: palette files, only inside <data>/syntax-palettes.
    let () = h.ok(
        "write_syntax_palette",
        json!({ "id": "night", "json": { "version": 1, "name": "Night" } }),
    );
    let palettes: semola_settings::SyntaxPalettes = h.ok("list_syntax_palettes", json!({}));
    assert_eq!(palettes.palettes[0].json["name"], "Night");
    h.err(
        "write_syntax_palette",
        json!({ "id": "../x", "json": {} }),
        IpcErrorCode::InvalidName,
    );
    let () = h.ok("delete_syntax_palette", json!({ "id": "night" }));
    let palettes: semola_settings::SyntaxPalettes = h.ok("list_syntax_palettes", json!({}));
    assert!(palettes.palettes.is_empty());

    let a = h.file("a.txt", "alpha\n");
    // `ReadResult` is untagged: each answer is parsed as the variant it must be.
    let text: semola_files::FileText = h.ok("read_file", json!({ "path": a }));
    assert_eq!(text.text, "alpha\n");
    let open: semola_files::large::LargeOpen = h.ok(
        "read_file",
        json!({ "path": a, "encoding": "UTF-8", "limits": { "largeMb": 0, "maxMb": 10 } }),
    );
    assert!(open.large);
    let chunk: semola_files::large::Chunk = h.ok("read_file_chunk", json!({ "id": open.id }));
    assert!(chunk.done);
    let () = h.ok("close_large_read", json!({ "id": open.id }));
    h.err(
        "read_file",
        // Absolute on every system, inside the data directory: in scope, but missing.
        json!({ "path": h.data.join("missing.txt") }),
        IpcErrorCode::NotFound,
    );

    let b = h.file("b.txt", "");
    let saved: semola_files::WriteResult = h.ok(
        "write_file",
        json!({ "path": b, "text": "beta\n", "encoding": "UTF-8", "bom": false, "eol": "lf" }),
    );
    assert_eq!(saved.size, 5);
    // m1-text-conversions: bytes, one character each, written as they are.
    let bin = h.file("b.bin", "");
    let saved: semola_files::WriteResult = h.ok(
        "write_file",
        json!({ "path": bin, "text": "‰P\r\n\r", "encoding": "windows-1252", "bom": false, "eol": null }),
    );
    assert_eq!(saved.size, 5);
    assert_eq!(std::fs::read(&bin).unwrap(), b"\x89P\r\n\r");
    let id: u64 = h.ok(
        "write_begin",
        json!({ "path": b, "encoding": "UTF-8", "bom": false, "eol": "crlf" }),
    );
    let () = h.ok("write_chunk", json!({ "id": id, "text": "x\ny\n" }));
    let committed: semola_files::WriteResult = h.ok("write_commit", json!({ "id": id }));
    assert_eq!(committed.size, 6);
    let id: u64 = h.ok(
        "write_begin",
        json!({ "path": b, "encoding": "UTF-8", "bom": false, "eol": "lf" }),
    );
    let () = h.ok("write_abort", json!({ "id": id }));
    h.err(
        "write_chunk",
        json!({ "id": id, "text": "z" }),
        IpcErrorCode::Internal,
    );

    let named: Vec<String> = h.ok("get_startup_files", json!({}));
    assert!(named.is_empty());
    let start: WireStartupWorkspace = h.ok("get_startup_workspace", json!({}));
    assert!(start.workspace.is_none() && start.error.is_none());

    h.file("root/sub/x.txt", "x");
    let ws = h.file("w.semola-workspace", r#"{"folders": [{"path": "root"}]}"#);
    // Written by a command inside the data directory, but not chosen by the user.
    h.err(
        "open_workspace",
        json!({ "path": ws, "source": "dialog" }),
        IpcErrorCode::OutOfScope,
    );
    h.err(
        "save_workspace",
        json!({ "path": ws, "json": { "folders": [] } }),
        IpcErrorCode::OutOfScope,
    );
    let session = h.webview.state::<Session>();
    assert!(session.scope.roots().is_empty());
    session.scope.choose_workspace(std::path::Path::new(&ws));
    let opened: semola_workspace::Workspace =
        h.ok("open_workspace", json!({ "path": ws, "source": "dialog" }));
    assert_eq!(opened.folders.len(), 1);
    let root = opened.folders[0].path.clone();
    let listing: semola_workspace::Listing = h.ok("list_dir", json!({ "path": root }));
    assert_eq!(listing.entries.len(), 1);
    let made: semola_workspace::Created = h.ok(
        "create_entry",
        json!({ "parent": root, "name": "new/.env.local", "kind": "file" }),
    );
    assert_eq!(made.folders.len(), 1);
    assert!(made.warnings.is_empty());
    h.err(
        "create_entry",
        json!({ "parent": root, "name": "new", "kind": "folder" }),
        IpcErrorCode::Exists,
    );
    h.err(
        "create_entry",
        json!({ "parent": root, "name": "..", "kind": "file" }),
        IpcErrorCode::InvalidName,
    );
    // Rename (m1-suggest-save-format): in the same folder, never over a name without replace.
    let made: semola_workspace::Created = h.ok(
        "create_entry",
        json!({ "parent": root, "name": "data", "kind": "file" }),
    );
    let renamed: String = h.ok(
        "rename_file",
        json!({ "path": made.path, "newName": "data.json", "replace": false }),
    );
    assert!(renamed.ends_with("data.json"));
    h.err(
        "rename_file",
        json!({ "path": renamed, "newName": "new", "replace": false }),
        IpcErrorCode::Exists,
    );
    h.err(
        "rename_file",
        json!({ "path": renamed, "newName": "../x.json", "replace": false }),
        IpcErrorCode::InvalidName,
    );
    let written: String = h.ok(
        "save_workspace",
        json!({ "path": ws, "json": { "folders": [{ "path": root }] } }),
    );
    assert_eq!(written, ws);
    // Watching: the workspace folder and a file in scope; a path outside is ignored.
    let a_file = h.data.join("a.txt").display().to_string();
    let watched: semola_watch::WatchSummary = h.ok(
        "set_watched",
        json!({ "roots": [root, "/nowhere"], "files": [a_file], "exclude": [".git"] }),
    );
    assert_eq!((watched.roots, watched.files, watched.ignored), (1, 1, 1));
    let none: semola_watch::WatchSummary = h.ok(
        "set_watched",
        json!({ "roots": [], "files": [], "exclude": [] }),
    );
    assert_eq!(none, semola_watch::WatchSummary::default());
    // A terminal in the workspace folder (the channel is a front-end id; the mock drops what is
    // sent on it); an unknown id is NotFound.
    let id: String = h.ok(
        "terminal_spawn",
        json!({ "cwd": root, "cols": 80, "rows": 24, "onEvent": "__CHANNEL__:7" }),
    );
    assert_eq!(id, "t1");
    let () = h.ok(
        "terminal_resize",
        json!({ "id": id, "cols": 100, "rows": 30 }),
    );
    let () = h.ok("terminal_write", json!({ "id": id, "data": "echo hi\r" }));
    let () = h.ok("terminal_ack", json!({ "id": id, "bytes": 10 }));
    let () = h.ok("terminal_kill", json!({ "id": id }));
    h.err(
        "terminal_write",
        json!({ "id": "t99", "data": "x" }),
        IpcErrorCode::NotFound,
    );
    // Only http and https links open (a valid one would start the browser).
    h.err(
        "open_url",
        json!({ "url": "file:///etc/passwd" }),
        IpcErrorCode::PermissionDenied,
    );
    let renamed: Vec<semola_workspace::RenamedFolder> = h.ok("follow_renamed_folders", json!({}));
    assert!(renamed.is_empty());
    let removed: bool = h.ok("remove_root", json!({ "path": root }));
    assert!(removed);
    h.err(
        "list_dir",
        json!({ "path": root }),
        IpcErrorCode::OutOfScope,
    );
    // The open workspace is remembered at every change, and forgotten when it is closed.
    let recent = h.data.join("recent.json");
    let last = || -> Value { serde_json::from_slice(&std::fs::read(&recent).unwrap()).unwrap() };
    assert_eq!(last()["last"]["file"], json!(ws));
    // A page loaded again: nothing is open, and the last project stays remembered.
    let again: WireStartupWorkspace = h.ok("get_startup_workspace", json!({}));
    assert!(again.workspace.is_none());
    assert_eq!(last()["last"]["file"], json!(ws));
    let _: semola_workspace::Workspace = h.ok("open_workspace", json!({ "path": ws }));
    let () = h.ok("close_workspace", json!({}));
    assert_eq!(last(), json!({ "version": 1, "last": null }));

    let () = h.ok(
        "set_dirty",
        json!({ "dirty": true, "prompt": { "title": "t", "message": "m", "discard": "d", "cancel": "c" } }),
    );
    let () = h.ok("set_dirty", json!({ "dirty": false }));
    let support: semola_dialogs::questions::QuestionSupport = h.ok("question_support", json!({}));
    assert_eq!(
        support.native,
        semola_dialogs::questions::native_questions()
    );
    let () = h.ok(
        "log_content",
        json!({ "kind": "file", "source": "a.txt", "text": "alpha" }),
    );
    let logs: semola_logs::access::LogInfo = h.ok("get_log_info", json!({}));
    assert!(logs.file.is_none());
    let names: Vec<String> = h.ok("list_encodings", json!({}));
    assert!(names.iter().any(|n| n == "UTF-8"));
    // No logs folder in the fresh data directory: NotFound, and no file manager opens.
    h.err("open_logs_folder", json!({}), IpcErrorCode::NotFound);

    h.registered("pick_open_file", json!({ "title": 5 }));
    h.registered("pick_save_file", json!({ "title": 5 }));
    h.registered("pick_folder", json!({ "title": 5 }));
    h.registered("open_folder", json!({ "title": 5 }));
    h.registered("pick_workspace_file", json!({}));
    h.registered("confirm_save", json!({}));
    // Last: it closes the test window.
    let () = h.ok("discard_and_close", json!({}));

    // Every command of the table was called, and nothing else.
    let listed: BTreeSet<&'static str> = bindings::commands().iter().map(|c| c.name).collect();
    assert_eq!(h.called, listed);
}

#[test]
fn contract_an_unknown_command_is_not_an_argument_error() {
    let mut h = Harness::new();
    let message = h
        .invoke("no_such_command", json!({}))
        .expect_err("unknown command")
        .to_string();
    assert!(!message.contains("invalid args"), "{message}");
}

/// The dialog types the commands read: shaped as the front end sends them.
#[test]
fn contract_prompts_deserialize_from_the_front_end_shape() {
    let p: semola_dialogs::Prompt = serde_json::from_value(
        json!({ "title": "t", "message": "m", "discard": "d", "cancel": "c" }),
    )
    .unwrap();
    assert_eq!(p.cancel, "c");
    let _: semola_dialogs::SavePrompt = serde_json::from_value(
        json!({ "title": "t", "message": "m", "save": "s", "discard": "d", "cancel": "c" }),
    )
    .unwrap();
    let _: semola_dialogs::SaveChoice = serde_json::from_value(json!("discard")).unwrap();
}
