# THINK: arch-core-crate

## Evidence (collected 2026-12-11, `env/dev` c8dd488)

- `src-tauri/Cargo.toml`: one package `semola-code` (lib `semola_code_lib`), no `[workspace]`; direct dependencies pinned (`tauri`, `serde`, `serde_json`, `tauri-plugin-log`, `log`, `regex`, `sha2`, `tauri-plugin-dialog`, `tauri-plugin-opener`, `encoding_rs`, `chardetng`).
- The seven core modules (`ipc_error`, `data_dir`, `fsutil`, `encoding`, `redact`, `content`, `logging`; 2481 lines) depend on each other only, plus `serde`, `serde_json`, `log`, `regex`, `sha2`, `encoding_rs`, `chardetng`. Tauri appears in two places only: `logging::plugin()` builds the `tauri-plugin-log` plugin, and `content::TerminalLog::write` takes the local time from `tauri_plugin_log::TimezoneStrategy`.
- `data_dir::test_support::TempDir` is used by the tests of `fsutil`, `retention`, `dialog`, `large`, `lib`.
- Every log record names its target explicitly (`EVENT_TARGET`, `CONTENT_TARGET`), so moving the modules to another crate does not change a log line.
- `files.rs` holds `Scope` and `canonical`; `workspace.rs` and `dialog.rs` import them. `workspace.rs` holds `StartupPaths` and `sort_startup_paths`, `large.rs` holds `file_args` (command-line paths).
- `lib.rs` `AppState`: `data_dir`, `log`, `scope`, `guard` (close guard, from `dialog`), `log_file`, `large` (large-file sessions), `startup_files`, `startup_workspace`. `dialog.rs` reads `state.scope` and `state.guard` through `crate::AppState` (baseline entry `rust dialog -> lib`).
- `npm run verify` runs `cargo fmt --check`, `clippy --all-targets` and `cargo test` on the one package; the CI `msrv` job runs `cargo check --locked --all-targets`.
- `npm run check:layers`: 60 module dependencies, 8 baseline entries.

## Decisions

1. **Cargo workspace** in `src-tauri`: the app package stays the workspace root (the Tauri CLI, `tauri.conf.json`, `target/` and `Cargo.lock` stay where they are) and gains `[workspace] members = ["crates/core"]`. `npm run verify` and the `msrv` job run fmt, clippy, test and check on the whole workspace (`--all` / `--workspace`).
2. **Crate `semola-core`** (`src-tauri/crates/core`, lib `semola_core`, same version, edition and MSRV): **no Tauri dependency**; the same pinned versions of `serde`, `serde_json`, `log`, `regex`, `sha2`, `encoding_rs`, `chardetng`. No new third-party dependency.
3. **Moves to the core, unchanged in behaviour:** `ipc_error`, `data_dir`, `fsutil`, `encoding`, `redact`, `content`, `logging`; their tests move with them. `data_dir::test_support` becomes public behind a `test-support` feature that the app enables for its tests only.
   - `logging::plugin()` stays in the app, in a new gateway-layer module `log_plugin.rs` (it builds a Tauri plugin);
   - `TerminalLog` takes the local-time clock from its creator instead of calling `tauri-plugin-log` (the app passes the same `TimezoneStrategy::UseLocal`), so the terminal log lines stay the same.
4. **Scope and startup paths in the core:** `Scope` and `canonical` move from `files` to `semola_core::scope` with their tests (`..` and symlink escapes included); `StartupPaths`, `sort_startup_paths` and `file_args` move to `semola_core::startup` (the workspace-file extension constant with them).
5. **`semola_core::Session`**: the shared state of one run, today `data_dir`, `log` (content config), `log_file`, `scope` and `startup` (the sorted command-line paths). The app manages the Session and each module's own resources as separate Tauri states: `dialog::Guard`, `large::Sessions`, and the handed-out-once startup lists. `AppState` goes away; commands take `State<'_, Session>` and the resource they need. The workspace and settings fields of the Session (ADR-0002) arrive when a back-end module owns them (A3); today they live in the front end.
6. **Layer check:** `layers.json` gains the crate (`semola_core` → core) and drops the moved modules; `check-layers.mjs` maps `semola_core::` uses to the core crate and scans the crate's sources as core; its tests cover it. The baseline loses the entries that no longer occur: at least `rust workspace -> files` and `rust dialog -> lib` (the check fails if a removed edge is still listed, and on any new one).
7. **No behaviour change:** every existing test passes; the explorer end-to-end check and a real-app start give the same log events; the IPC commands and payloads do not change.
8. **Docs:** ARCHITECTURE.md (module map, baseline table), DEPENDENCIES.md (the core crate's dependencies), CHANGELOG.

## Deviations

- The Session holds no workspace or settings yet: the back end does not own them until A3; ARCHITECTURE.md says so.
- `log_plugin.rs` is a new app module (gateway layer) so that the core needs no Tauri.

## Risk

Approval-gate level **HIGH**, triggers:
- path-scope security code moves crate (`Scope`, `canonical`);
- more than 10 files.

Rollback: `git revert` of the task's squash commit.

## Contingencies

- If the Tauri CLI does not build with the workspace root, the app moves to `src-tauri/crates/app` only after a plan revision.
- If a test needs a core item that is private, the item becomes `pub(crate)`-free only through the `test-support` feature, never public API.
