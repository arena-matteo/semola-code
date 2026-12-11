# THINK: arch-gateway (A2)

## Evidence (2026-12-11, `env/dev` 045eb61)

- 28 `#[tauri::command]`s: 22 in `src-tauri/src/lib.rs`, 6 in `dialog.rs` (`pick_open_file`, `pick_folder`, `pick_workspace_file`, `pick_save_file`, `confirm_save`, `set_dirty`). No event is sent to the FE today (no `emit`).
- `lib.rs` also holds the helpers of the commands (log-event fields, startup hand-out), `StartupHandout` and `run()` (setup).
- The FE calls the commands through `src/lib/ipc/{app,files,workspace,log}.ts` and `src/lib/log.ts`, with hand-written types in `src/lib/ipc/types.ts` (179 lines, "kept in sync with the Rust side" by hand).
- The baseline entry `rust dialog -> lib` was already removed by A1 (the Session); the roadmap's expected evidence is met before this task.
- Binding generators (crates.io, 2026-12-11):
  - `ts-rs` 12.0.1: stable, MIT, rust-version 1.78; derives TypeScript declarations from Rust types and reads serde attributes (`rename_all`, `tag`, `skip_serializing_if`);
  - `specta` 2.0.0-rc.29 / `tauri-specta` 2.0.0-rc.30 / `specta-typescript` 0.0.16: still release candidates, and `specta` needs Rust 1.95, above the project's 1.94 (`rust-version`, the msrv CI job).
- `tauri` 2.13.0 has a `test` feature (`tauri::test::mock_builder`, `get_ipc_response`) that runs commands through the real IPC layer on a mock runtime, without a window.

## Decisions

1. **Gateway module** `src-tauri/src/gateway/`: every command moves there, grouped by area (`app`, `settings`, `files`, `workspace`, `dialogs`, `logs`), with its log-event helpers and `StartupHandout`. A command checks and converts its arguments, calls one BE4FE module (or the Session), maps the result and writes the log event. `lib.rs` keeps the module list and `run()` (setup and `generate_handler!`, which calls the gateway). `dialog.rs` keeps the dialog logic (BE4FE: `Guard`, `register_pick`, the prompts, `ask`, the close guard); its 6 commands move to `gateway/dialogs.rs`. Command names, argument names and payloads do not change. `layers.json`: `gateway` → gateway.
2. **Generator: `ts-rs` 12.0.1** (specta is a release candidate and needs Rust 1.95). It is an optional dependency of `semola-core` behind a feature `bindings`, and a dev-dependency of the app with that feature, so the release binary does not contain it. The IPC types (core: `IpcError`, `IpcErrorCode`, `Eol`…; app: `AppInfo`, `FileText`, `ReadResult`, `Listing`, `WorkspaceFile`…) derive `TS` under `cfg_attr`.
3. **Generated files** in `src/lib/ipc/generated/`:
   - one `.ts` per type, from `ts-rs`;
   - `commands.ts`: an interface mapping every command name to its argument and result types, written from a table in the gateway (`gateway::COMMANDS`).
   A Rust test (`bindings`) renders all of them and compares them with the files on disk: a difference fails the test, so `npm run verify` and every CI job fail on stale files. `SEMOLA_BLESS_BINDINGS=1` rewrites them. The folder is excluded from Prettier and ESLint (generated).
4. **FE:** `src/lib/ipc/types.ts` re-exports the generated types under their current names; the hand-written client functions keep their names and signatures and call a typed `call(name, args)` checked against `commands.ts`. Type names or shapes that `ts-rs` writes differently (for example `path: string | null` for `path?: string`) are aligned with `#[ts(...)]` attributes, not by changing the payloads.
5. **Contract test** (`tauri` `test` feature, dev-dependency only): a mock app with the real `generate_handler!` list and managed states on a temporary data directory calls every command by name with a JSON fixture shaped as the FE sends it, and checks that the answer deserializes into the declared result type (or `IpcError`). The 5 dialog commands that open an OS dialog cannot run headless: the test calls them with a wrong argument and checks the answer is an argument error, not "unknown command", which proves they are registered with that name. A command in `COMMANDS` but not registered, or registered with another name, fails the test.
6. **Order of steps:** gateway move (S1), generator and generated types (S2), FE on the generated types (S3), contract test (S4), end-to-end, docs, PR (S5). Each step leaves `npm run verify` green.
7. **No behaviour change:** every existing Rust and FE test, the explorer end-to-end check and a real start compared with the build before (as in A1) pass unchanged.

## Deviations

- The roadmap expects "the baseline entry dialog → lib removed": A1 removed it already; this task records that.
- The client functions stay hand-written (thin, typed against the generated `commands.ts`) rather than generated: `ts-rs` generates types only. Their names and signatures are part of the FE's API and stay stable; the generated command table makes any mismatch a type error.
- The 5 OS-dialog commands are contract-tested for registration and argument names only (decision 5).

## Risk

HIGH: a new dependency (`ts-rs`, dev and feature-gated); the IPC contract is regenerated; about 15 files change.

## Contingencies

- If `ts-rs` cannot express a current payload exactly, the type keeps a hand-written declaration in `types.ts`, listed in ARCHITECTURE.md, and the contract test still covers it.
- If the `tauri` `test` feature does not build on Windows or macOS in CI, the contract test runs on Linux only (`cfg`) and the PR says so.

## Revision 2 (2026-12-11)

- **Evidence:** CI run 48783407267 on PR #38 failed on Windows only, in S4's contract test: the fixture path `/no/such/semola/file` is absolute on Unix but not on Windows, where the scope rightly answers `OutOfScope` instead of the expected `NotFound`. Ubuntu and macOS passed; the code under test is right.
- **Decision 8:** S4 is reopened as a correction: every fixture path in the contract test is built from the temporary data directory (absolute on every system); a missing file is `<data>/missing.txt`. Nothing else in S4 changes.
- **Steps:** S1-S3 unchanged (their PASS reports carry over); S4 reworded as above; S5 unchanged and run again after S4 (its revision-1 attempt is BLOCKED, `report.S5.r1.json`).
