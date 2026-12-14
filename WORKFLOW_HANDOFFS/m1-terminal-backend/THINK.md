# THINK: m1-terminal-backend

## Evidence (2026-12-14, `env/dev` 8858bcc)

- KB §e: xterm.js needs a PTY backend; flow control by watermarks (HIGH 100000, LOW 10000 bytes) acknowledged by the front end [S34]; `portable-pty` (wezterm) picks the native PTY with `native_pty_system()` [S35]; ConPTY needs Windows 10 1809+ [S36]. Default shell: `$SHELL -l` on macOS and Linux (GUI apps do not inherit the shell's `PATH` [S4]), fallback `/bin/sh`; on Windows `pwsh`, else `powershell.exe`, else `cmd.exe`. Working directory: the workspace root.
- `portable-pty` 0.9.0 is the current release, license MIT (crates.io, checked 2026-12-14; the KB had it UNVERIFIED). Its resolved tree adds 26 crates, all MIT, Apache-2.0, BSD-2-Clause or Unicode-3.0 combinations: anyhow, bitflags, cfg-if, downcast-rs, filedescriptor, lazy_static, libc, log, nix 0.28, serial2, shared_library, shell-words, thiserror, winapi, windows-sys, winreg and their macro crates. It declares no minimum Rust version; the project's is 1.94. New runtime dependency: HIGH-risk trigger.
- The core already has `content::TerminalLog` (one file per terminal under `<data>/logs/terminal/`, `IN`/`OUT` lines, the password-prompt filter `redact::PromptFilter`, redaction, `log.captureContent`), written for this task and not yet used.
- The gateway streams `semola-watch` batches with `app.emit`; no command uses a Tauri `Channel` yet. Commands are listed once in `invoke_handler!` (`gateway/mod.rs`) for the app and the contract test; TypeScript types and commands are generated from `gateway/bindings.rs` (ts-rs) into `src/lib/ipc/generated/`.
- The app keeps per-module state with `app.manage` (`WatchState`, `large::Sessions`) and logs `app.exit` on `RunEvent::Exit`.

## Decisions

1. **A new BE4FE crate `semola-pty`** (`src-tauri/crates/pty`, ADR-0002), depending on `semola-core`, `serde` and `portable-pty` =0.9.0 (`ts-rs` under its `bindings` feature, like the others). It knows nothing of Tauri:
   - `Shell` and `default_shell(os, env, exists)`: a pure function, tested for each OS with fake environments. macOS and Linux: `$SHELL` when it is an absolute path to an existing file, with `-l` (login shell); else `/bin/sh -l`. Windows: `pwsh.exe` when found on `PATH`, else `powershell.exe`, else `%ComSpec%` or `cmd.exe`, without arguments. Nothing from the front end chooses the program or its arguments (roadmap: "no shell command strings from the front end"; profiles come with `m2-terminal-profiles`).
   - `Terminals`, the session manager: `spawn(SpawnOptions { cwd, cols, rows }, sink) -> TerminalId`, `write(id, bytes)`, `resize(id, cols, rows)`, `ack(id, bytes)`, `kill(id)`, `kill_all()`. The environment is the app's own plus `TERM=xterm-256color` and `COLORTERM=truecolor`. Each session has a reader thread that sends `Output::Data(text)` chunks (at most 8 KiB, never splitting a UTF-8 character: an incomplete tail waits for the next read; invalid bytes become U+FFFD) and, when the process ends, `Output::Exit { code }`. Sizes are clamped (1..=1000 columns, 1..=500 rows); ids are counters (`t1`, `t2`, ...), never reused.
   - **Flow control** (KB §e, [S34]): a `FlowGate` per session counts the bytes sent and not yet acknowledged; above HIGH (100000) the reader stops reading (so the PTY and then the program block) until acknowledgements bring the count down to LOW (10000). A pure struct, unit-tested; `kill` releases a paused reader.
   - `kill` ends the child and closes the PTY; dropping `Terminals` kills every session.
2. **Gateway `gateway/terminal.rs`**, state `TerminalState` (`app.manage`):
   - `terminal_spawn { cwd?, cols, rows, onEvent: Channel<TerminalEvent> } -> TerminalId`. `cwd` must be one of the workspace folders (`Scope::roots()`, after `Scope::check`); none or a refused one starts in the user's home folder (the refusal is logged). The channel carries `{ kind: "data", data }` and `{ kind: "exit", code }`.
   - `terminal_write { id, data }`, `terminal_resize { id, cols, rows }`, `terminal_ack { id, bytes }`, `terminal_kill { id }`; an unknown id is an `IpcError` (`notFound`).
   - **Sessions killed on window close** (roadmap): on the main window's `Destroyed` event and on `RunEvent::Exit`, `kill_all`, logged with the count.
   - **Logging** (D13): `terminal.spawn { id, shell (program name only), args, cwd: "root" | "home", cols, rows }`, `terminal.exit { id, code }`, `terminal.kill { id }`, `terminal.killAll { count }`, `terminal.cwdRefused`; input and output through `TerminalLog` (`<data>/logs/terminal/<launch>-<id>.log`, the launch id of this launch's activity log), which hides input after a password prompt and redacts the rest; with `log.captureContent` off it records sizes only. A log that cannot be created does not stop the terminal (logged once).
3. **Front end, platform only** (UI out of scope): `src/lib/ipc/terminal.ts` (`spawnTerminal(options, onEvent)` returning `{ id, write, resize, ack, kill }`), over the generated bindings; the contract test and `bindings.rs` list the five commands and their types. No feature or shell code uses it yet (`m1-terminal-panel`).
4. **Layers and docs.** `docs/architecture/layers.json` gains `semola_pty` as `be4fe` (owner's approval through this plan); docs/ARCHITECTURE.md (crate table, gateway, Channel), docs/DEPENDENCIES.md (`portable-pty` and the note on its tree), CHANGELOG (Unreleased, backend only), docs/FEATURES.md (TM-01: backend delivered, panel in T28).
5. **Checks.**
   - `semola-pty` unit tests: `default_shell` for each OS (SHELL set, missing, relative, pointing nowhere; pwsh present or not; ComSpec), `FlowGate` (pauses above HIGH, resumes at LOW, kill releases), the UTF-8 chunker (split character, invalid bytes, 8 KiB cap), size clamping.
   - `semola-pty` integration tests (`tests/pty.rs`, roadmap evidence): on each CI system, the default shell spawned in a temporary folder runs `echo semola-pty-ok` written to its input and the output contains it; `resize` succeeds on a live session; `kill` ends it with an `Exit`; a program that writes a lot without acknowledgements stops below HIGH plus one chunk, and resumes after acks. Command: `cargo test --manifest-path src-tauri/Cargo.toml -p semola-pty` (the roadmap's `cargo test ... pty`, made exact).
   - Gateway tests: `cwd` checked against the workspace folders; the contract test with the new commands; the terminal log written with a password typed after a prompt hidden.
   - TypeScript test of `terminal.ts` (calls and channel events through the IPC mock).
   - No owner check in the app: there is no UI. The evidence is the CI on the three systems (the integration test runs on Linux, macOS and Windows).

## Risk

HIGH: terminal/PTY and process spawning; a new runtime dependency (`portable-pty` and 26 transitive crates).

- Guards: the front end cannot choose the program or its arguments, only a workspace folder as working directory; sessions die with the window and the app; flow control bounds memory; input after a password prompt is never logged, the rest is redacted and stays local (D13); ids are checked.
- Rollback: revert the squash commit. Nothing on disk changes except new terminal log files under `<data>/logs/terminal/`, which the log retention already removes.

## Revision 2 (2026-12-14, the CI of S4)

Evidence: PR #69, run 49278895530. Linux and macOS passed every test, the PTY integration tests included. Windows failed in the unit test of the Unix rule (`shell::tests::unix_uses_shell_as_a_login_shell`): the rule checks `$SHELL` with `Path::is_absolute`, which on Windows is false for `/usr/bin/zsh` (no drive), so the pure function gives a different answer depending on where it runs. `cargo test` stopped there, so the PTY integration tests have not run on Windows yet (`evidence/S4.ci.partial.txt`).

6. **The Unix rule does not depend on the system running it.** `default_shell(Os::Unix, ...)` accepts `$SHELL` when it starts with `/` and names an existing file; the rest of THINK 1 is unchanged. The unit tests then pass on every system.
7. **The flow-control integration test on Windows.** ConPTY keeps its own screen and, after a pause, may send the current screen instead of every line written meanwhile. The test keeps its checks on every system (output stops near HIGH without acknowledgements and does not end; with acknowledgements it resumes and the program ends), while the counts (60000 lines, more than HIGH bytes after the pause) stay on macOS and Linux, where the PTY passes every byte. If the Windows integration tests still fail, the plan is revised again with that evidence.
