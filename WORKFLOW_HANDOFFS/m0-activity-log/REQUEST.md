# Original request: m0-activity-log

Source: Claude Code session, owner message of 2026-12-05 (verbatim): "avvia T03", answering the offer to start roadmap task T03.

Owner decisions that shaped the task (EV-002, recorded in `WORKFLOW_HANDOFFS/roadmap/change/THINK.r3.md`):
- log all activity, including file contents, typed text, clipboard, terminal I/O and environment variables;
- but no passwords, usernames or session tokens;
- local only, never sent anywhere;
- log files never committed ("ovviamente il file di log nei commit push che faremo sul repo remoto li scluderemo").

Task request, as written in `docs/ROADMAP.md` (block T03, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m0-activity-log
Intent: Log all app activity from the first launch into <data>/logs/ (one file per launch, terminal sessions under logs/terminal/): lifecycle, commands, file operations, settings, errors and panics, plus full content capture (file text, editor changes, clipboard, terminal I/O, environment) through a content API, with redaction of passwords, usernames and session tokens.
Task class: substantial
Context: KB §o; DG-01; docs/ROADMAP.md §Logging and D13. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-activity-log/.
Constraints: tauri-plugin-log with a Folder target in the data dir, never LogDir; capability log:default only; redaction in Rust before any write; 1 MB per content event (then first 1 MB + size + SHA-256); setting log.captureContent (default on); retention 14 days / 20 files / 500 MB; no network code; README section on what is logged, redaction limits and deletion. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m0-activity-log, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust unit tests for the redaction table (positive and negative samples: env names, <user> in paths, key/value pairs, Authorization and Cookie headers, URL userinfo, JWT, token prefixes, password prompts), retention and size caps; manual run showing a session log in data/logs/ and nothing written elsewhere.
Out of scope: Log access commands and settings UI (m1-log-access); events of features not built yet (each later task adds its own under D13). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-portable-data-dir
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml logging (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: new dependencies (tauri-plugin-log, log, @tauri-apps/plugin-log); file-system writes (data dir); sensitive data at rest (content capture)
```
