# roadmap: THINK r3, evolution EV-002 (activity log, save-bytes warning)

**Kind:** `evolution`.

**Trigger:** owner message of 2026-12-05 (verbatim): "1: lasciamo come e`. Tanto nel momento del salvataggio del file faremo in modo che ci sia un popup che avverta del rischio che si corre facendo la cosa. Ti chiedo inoltre di predisporre sin da subito il progetto a loggare qualsiasi attivita mentre lo si usa. Questo ci permette di verificare se faro correttamente i test e a te di fare debugging."

**Observed vs expected.**
- Observed: no logging feature, task or architecture rule exists. TX-02 "Save bytes as file…" has no warning step.
- Expected: an activity log from M0 on, in the portable data dir; a rule that every later task logs its actions; a warning popup before saving decoded bytes.

## Evidence (retrieved 2026-12-05)

| Source | Fact |
| --- | --- |
| https://v2.tauri.app/plugin/logging/ | Official plugin `tauri-plugin-log` + JS `@tauri-apps/plugin-log`. Targets `Stdout`, `Webview`, `LogDir`, `Folder { path, file_name }`. Default file target is the OS app-logs dir (Linux `$XDG_DATA_HOME/{id}/logs`, macOS `~/Library/Logs/{id}`, Windows `{LocalAppData}/{id}/logs`). `max_file_size` (file discarded at the limit without rotation), `RotationStrategy::KeepAll` (only variant shown). `level`, `level_for`, `filter`, `format`; default timezone UTC, `TimezoneStrategy::UseLocal`. JS `trace/debug/info/warn/error`, `attachConsole`. Capability `log:default`. Rust ≥ 1.94. |
| https://docs.rs/tauri-plugin-log/latest/tauri_plugin_log/ | Version 2.10.2; re-exports `fern` and `log`. |
| https://github.com/tauri-apps/plugins-workspace/tree/v2/plugins/log | "MIT or MIT/Apache 2.0 where applicable". Platforms: Linux, Windows, macOS, Android, iOS. |
| https://docs.rs/log/latest/log/ | `log` 0.4.35: macros `error!` … `trace!`; max level defaults to `Off` until set. |

## Proposed decisions (approved with r3)

1. **DG-01 Activity log** (Must, M0): one log per launch in `<data>/logs/`, through `tauri-plugin-log` with a `Folder` target. The OS default dir would break portability (PL-01).
   - What is logged: app start/stop with version, OS and session id; every command executed (command id, origin palette/menu/key, outcome, duration); file open/save/create/rename/delete (path, size, encoding); settings changes (key, old/new value); terminal session start/stop (shell, exit code); conversions (converter id, input length, outcome); warnings, errors, Rust panics, uncaught front-end errors.
   - What is never logged: file contents, typed text, clipboard, terminal input/output, environment variables. Paths are logged: the file stays local and is never uploaded.
   - Retention: size cap per file plus app-side deletion of logs older than 14 days or beyond 20 files. Only `KeepAll` rotation is documented, so the app cleans up itself.
   - Level `info` by default; `debug` via setting, `--log-level` or `SEMOLA_LOG`. Local timezone with offset in each line.
2. **DG-02 Log access** (Should, M1): commands "Open logs folder", "Copy current log path" and "Add log marker…" (writes a line typed by the user, e.g. "TEST 4 start", so manual test sessions can be checked later), plus the level in the settings UI.
3. **D13, architecture rule:** every task after `m0-activity-log` logs its user-visible actions through the logging module (Rust `log` macros; front-end wrapper over `@tauri-apps/plugin-log`), with event names `<area>.<action>`, and never logs content. Each plan lists its log events; review checks them.
4. **TX-02 warning:** "Save bytes as file…" first shows a warning popup (risk: the bytes are written as decoded, unchecked; possible overwrite). Cancel is the default button. The save is logged.

## Roadmap impact

- New task `m0-activity-log` (T03, after `m0-portable-data-dir`). HIGH-risk candidate: new dependencies (`tauri-plugin-log`, `log`, `@tauri-apps/plugin-log`), file-system writes (data dir).
- New task `m1-log-access` after `m1-settings-ui` and `m1-command-palette`; dependency of `m1-mvp-release`. HIGH-risk candidate: file-system writes (marker lines in the log).
- `m1-text-conversions`: constraint for the warning popup.
- Counts M0 9, M1 26; D13; Architecture subsection "Logging"; M0 and M1 demo and acceptance lines; coverage row DG-01; two HIGH-risk rows.
- KB: topic "o. Activity logging", sources S78–S81. FEATURES: DG-01, DG-02, TX-02 description, requested-feature row "Activity log", counts 68 (Must 40, Should 18, Could 10).

## Impact (C2)

- **affected_paths:** `docs/ROADMAP.md`, `docs/FEATURES.md`, `docs/KNOWLEDGE_BASE.md`, `WORKFLOW_HANDOFFS/kb-feature-spec/checks`. Same scope as r2.
- **Reopened:** S1, S2, S3, C3-KB, C4-FEATURES, C5-ROADMAP and C6-VERIFY, whose paths include affected paths. They are re-verified by D5-VERIFY.
- **Invariants:**
  - existing feature IDs and task slugs unchanged;
  - every existing Must still covered;
  - no source code;
  - KB topics a–n unchanged except the Sources table;
  - task blocks unchanged except the two release dependencies and the `m1-text-conversions` constraint.

## Insertion (C3)

`new_milestone`: every r2 step is complete. The D-steps are appended after them.

## Relation to open work

CR-001 on `m0-tauri-scaffold` has disjoint paths, and K11 does not apply across tasks. `m0-tauri-scaffold` stays as approved; logging lands in its own task T03.

## Risk

Approval-gate level **MEDIUM**: docs only, same scope as r2. Rollback: `git revert` of the EV-002 commits.

Contingencies: K1..K12 apply as written in change-assurance
