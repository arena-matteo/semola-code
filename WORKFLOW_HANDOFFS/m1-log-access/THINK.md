# m1-log-access: THINK (decision record)

## Evidence (collected 2026-12-08, `main` 5734235)

| Item | Value | Source |
| --- | --- | --- |
| Log file | one per launch, `<data>/logs/semola-<stamp>-<id>.log` (`logging::Session::file_path`); after 50 MB the plugin renames the full file and keeps writing to the same name (`RotationStrategy::KeepAll`), so the current path does not change | `src-tauri/src/logging.rs` |
| Folder | `logging::log_dir(data_dir)` = `<data>/logs` | `src-tauri/src/logging.rs` |
| Startup config | `LogConfig {level, capture_content, …}` in `AppState.log`; settings apply at the next start | `src-tauri/src/lib.rs`, `content.rs` |
| Redaction | every record, from Rust or from the front end through the plugin's `log` command, is redacted in `format_record` | `src-tauri/src/logging.rs` |
| Front end | `logEvent(name, fields, level)` in `src/lib/log.ts` | — |
| Settings UI | `log.level` and `log.captureContent` already have rows in the Settings tab (T12), "applies at the next start" in their descriptions | `src/lib/settings/schema.json` |
| Capabilities | main window: `core:default`, `log:default` only | `src-tauri/capabilities/default.json` |
| Opener | `tauri-plugin-opener` 2.7.3 (2026-11-10): latest stable, `tauri ^2.12`, rust-version 1.90, Apache-2.0 OR MIT; new transitive crates `open` 5 and, on Linux, `zbus` 5; 3.x is alpha | crates.io |

## Decisions

1. **Rust** (`src-tauri`): depend on `tauri-plugin-opener = "=2.7.3"` and register it; **no** opener permission in the capabilities (a test pins the capability list). New commands:
   - `get_log_info` → `{ folder, file, level, captureContent }` (camelCase; `file` null when the log could not start); the session's file path is kept in `AppState`;
   - `open_logs_folder` (no arguments) opens `<data>/logs` with the OS file manager through the opener's Rust API; logs `log.openFolder {outcome}`; errors map to `IpcError`.
2. **Commands** (rule from T13): `workbench.action.openLogsFolder` "Open Logs Folder", `workbench.action.copyLogPath` "Copy Current Log Path", `workbench.action.addLogMarker` "Add Log Marker…", category "Developer" / "Sviluppo"; no default keys.
3. **Marker** (owner decision): an input box in the palette's overlay (prompt, Enter adds, Esc cancels, empty text not written); `logEvent("log.marker", { text })` at info level, text trimmed and cut to 1000 characters; redaction applies in Rust. When the running log level is `warn` or `error` the marker would be dropped, so the status bar says so instead of confirming.
4. **Copy path** (owner decision): `navigator.clipboard.writeText(file)`; on failure the status-bar message shows the path.
5. **Status bar**: a short message item (role status) for confirmations and errors, cleared after a few seconds or by the next message; a **Full log** item while content capture is on for this run, with a tooltip, opening the Settings tab searching "log" (owner decision).
6. **Settings UI**: already delivered by T12 for both log settings; this task only adds the way there from the indicator (the Settings view takes an initial search).
7. **Verification**: Rust unit tests (log info serialization, folder path, capabilities pinned) and Vitest for the commands, the input box, the messages and the indicator with a fake backend; real-app check: the owner adds a marker and opens the folder; the agent then reads the current log file for the `log.marker` line (the roadmap's e2e evidence).

## Deviations

- Roadmap evidence "e2e: marker appears in the current log file" is a real-app check (owner plus a read of the log file by the agent), as there is no E2E suite (owner decision in T12/T13).
- "log level and content capture in the settings UI" was delivered by T12 (schema-generated rows); not redone.

## Risk

Approval-gate level **HIGH**, triggers:
- **new runtime dependency**: `tauri-plugin-opener` 2.7.3 (with `open`, `zbus` on Linux);
- **process spawning**: the opener starts the OS file manager (path fixed in Rust, no web permission);
- **file-system writes**: markers written to the log (roadmap trigger), through the logging module only;
- **more than 10 files**.

**Rollback:** `git revert` of the squash commit; no data format changes.

Contingencies: K1..K12 apply as written in change-assurance
