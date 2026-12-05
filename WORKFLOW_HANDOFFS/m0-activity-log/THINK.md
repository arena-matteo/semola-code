# m0-activity-log: THINK (decision record)

## Evidence (collected 2026-12-05)

| Item | Value | Source |
| --- | --- | --- |
| `tauri-plugin-log` | 2.10.2 (latest 2.x; crates.io latest is 3.0.0-alpha.3, not used). Apache-2.0 OR MIT. Crate `rust-version` 1.90; the Tauri guide says "at least 1.94". Project `rust-version` 1.92, local toolchain 1.100 | `cargo info tauri-plugin-log@2.10.2`; KB S78 |
| `@tauri-apps/plugin-log` | 2.10.2, MIT OR Apache-2.0, depends on `@tauri-apps/api ^2.12.0` (we have 2.13.0) | `npm view` |
| `log` | 0.4.35, MIT OR Apache-2.0, rust-version 1.71 | `cargo info log`; KB S81 |
| `regex` | 1.13.2, MIT OR Apache-2.0; "guarantees linear time matching on all inputs" (no catastrophic backtracking on logged content) | `cargo info regex` |
| `sha2` | 0.11.3, MIT OR Apache-2.0, rust-version 1.88 (SHA-256 of content above the 1 MB cap) | `cargo info sha2` |
| Plugin behaviour | `Folder { path, file_name }` target; the default `LogDir` is outside the portable data dir; `max_file_size` + `RotationStrategy::KeepAll`; `format` closure; `TimezoneStrategy::UseLocal`; JS `trace…error`; capability `log:default` | KB §o [S78] |
| Data dir | Resolved in `setup` by `data_dir::resolve_from_env` (T02), so the plugin is registered at runtime there: `app.handle().plugin(...)` | T02 code |
| `.gitignore` | `data/`, `src-tauri/data/` and `target/` are ignored; a `.log` elsewhere is not | `git check-ignore` (2026-12-05) |

## Decisions

1. **Dependencies (HIGH trigger):**
   - Rust: `tauri-plugin-log =2.10.2`, `log =0.4.35`, `regex =1.13.2`, `sha2 =0.11.3`.
   - JS: `@tauri-apps/plugin-log 2.10.2` (exact).
   - All four crates are recorded in DEPENDENCIES.md with licenses. `regex` is chosen for its linear-time guarantee; `sha2` because the KB design asks for a SHA-256 above the cap.
2. **One file per launch** in `<data>/logs/semola-<YYYYMMDD-HHMMSS>-<session>.log`.
   - Session id = start time + pid, in hex; no random dependency.
   - Local time with offset.
   - `max_file_size` 50 MB with `KeepAll`, so a long session continues in a new file instead of losing lines.
   - Startup prints `semola: log file <path>`.
3. **Redaction in Rust, on every line.** The plugin's `format` closure passes every record, including those sent from JS, through `Redactor::redact` before writing. Terminal session files use the same redactor.
   - Rules (owner: no passwords, usernames or session tokens):
     - env values whose name contains PASS, PASSWD, PWD (except `PWD`/`OLDPWD`), SECRET, TOKEN, KEY, AUTH, CREDENTIAL, SESSION, COOKIE, USER or LOGNAME;
     - the OS account name → `<user>`;
     - `key=value` / `"key": "value"` with such key names;
     - `Authorization:`, `Cookie:` and `Set-Cookie:` values;
     - URL userinfo `scheme://user:pass@`;
     - JWT `eyJ….….…`;
     - token prefixes `ghp_`, `gho_`, `ghu_`, `ghs_`, `ghr_`, `github_pat_`, `xox[abprs]-`, `AKIA…`, `sk-…`;
     - terminal input after a prompt ending in `password:`, `passphrase` or `PIN:` (any case), until Enter.
   - Best effort, as the README will say. A table of positive and negative samples is tested.
4. **Content API** (`log_content(kind, source, text)`, Rust function and IPC command):
   - Honours `log.captureContent` (default `true`).
   - Caps each event at 1 MB: above it, logs the first 1 MB, the size and the SHA-256.
   - Kinds: `file`, `edit`, `clipboard`, `env`, `settings`. Terminal I/O goes to `logs/terminal/<session>.log` through `TerminalLog` (an API for `m1-terminal-backend`).
   - The environment is logged once at startup.
5. **Settings for logging**, read once at startup from `settings.json`:
   - `log.captureContent` (bool), `log.level` (`error`…`trace`);
   - overridden by `--log-level` and `SEMOLA_LOG`;
   - invalid values → defaults plus a warning line.
6. **Events now:**
   - `app.start` (version, OS, session, data dir, portable), `app.exit`;
   - `panic` (panic hook), `error.frontend` (window `error` / `unhandledrejection`);
   - `settings.read` / `settings.write` (file, outcome, and the content through the content API).
   - Later tasks add their own events under D13.
7. **Retention at startup:** delete logs older than 14 days, then the oldest beyond 20 files, then the oldest until `logs/` (terminal included) is ≤ 500 MB. Never the current file.
8. **Never committed:**
   - `.gitignore` gets `*.log` and `logs/`;
   - a new `check:no-logs` script fails if git tracks any `*.log` or `logs/` path, and it runs in `npm run verify`.
   - The existing `evidence/*.log` launch logs of T01/T02 are tracked audit files. They are renamed to `.txt` so the rule has no exceptions; their content is unchanged.
9. **Front end:** `src/lib/log.ts` with `logEvent(name, fields)`, `logContent(kind, source, text)` and `installErrorCapture()`, called from `main.ts`. Components never import the plugin directly.

## Risk

Approval-gate candidate **HIGH**:
- new dependencies (4 crates, 1 npm package);
- file-system writes (`<data>/logs/`, deletions by retention);
- sensitive data at rest (content capture).

Mitigations:
- writes are confined to the data dir and retention deletes only `*.log` files there;
- redaction runs in Rust and is tested;
- no network code;
- logs are ignored by git and checked in `verify`;
- the owner reviews a real log in the smoke step.

**Rollback:** `git revert` of the task's commits. Logs live in the git-ignored data dir and can be deleted.

Contingencies: K1..K12 apply as written in change-assurance
