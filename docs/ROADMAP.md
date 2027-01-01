# Semola Code — Roadmap

Status: draft, 2026-12-04; text-conversion tasks added 2026-12-05 by evolution EV-001, activity-log tasks by EV-002; file icons, git, accounts and Claude on 2026-12-12 by EV-003; the title bar `m1-title-bar` on 2026-12-12 at the owner's request (D17); syntax color palettes on 2026-12-13 by EV-004 (D18). Workflow task: `roadmap`. Inputs: `docs/FEATURES.md`, `docs/STACK_DECISION.md`, `project-context.md`.

This file is a backlog of **task requests**. Each fenced `TASK REQUEST` block below is self-contained and can be pasted into the Promptizer stage, one at a time, in order. Nothing here is started. A task begins only when the owner pastes it. Each task then gets its own `WORKFLOW_HANDOFFS/<slug>/`, its own plan, and a human approval of that exact plan revision.

Verification commands in M0 tasks are **PROPOSED** until M0 sets up the toolchain. After `fill-project-context-regression`, the commands in project-context.md are the authoritative ones.

## Decisions

Inconsistencies and gaps found while reading the three inputs, each with its resolution.

| # | Finding | Resolution | Rationale |
| --- | --- | --- | --- |
| D1 | STACK_DECISION adds **Svelte**. The original hypothesis named only TypeScript. | Use Svelte, kept thin: stores and components only, no SvelteKit. | Small runtime. The owner's other Tauri project already uses Svelte. The ADR rates the choice low-impact. |
| D2 | FEATURES lists both "JSON/XML structure outline" and a separate "YAML/TOML structure outline" (OL-03, Could). The request says "+YAML/TOML if cheap". | OL-03 stays a Could in M2. YAML is in. TOML ships only if a tree parser needs no heavy new dependency, and the task records that decision. | "If cheap" equals Could. The KB found no confirmed first-party TOML tree parser. |
| D3 | FEATURES complexity uses S/M/L. The workflow needs plans of at most ~6 steps. | Every L feature is split into several tasks (for example TM-01 → `m1-terminal-backend` + `m1-terminal-panel`). Every task lists its expected plan size. | Keeps each Executor invocation atomic and reviewable. |
| D4 | project-context.md leaves the regression suite as `<TBD after M0 skeleton>`. | This roadmap defines the commands (§Quality gates). `fill-project-context-regression` writes them into project-context.md at the end of M0. | The request requires a dedicated task, and the toolchain must exist before the commands are real. |
| D5 | FEATURES PL-03 says "targets in ROADMAP", and STACK_DECISION R2/R3 doubt the Windows and Linux numbers. | Numeric budgets are defined below as **proposals**. `m0-perf-baseline` measures them and records an owner decision to confirm or revise them. | Avoids building on third-party CI numbers (KB S13). |
| D6 | project-context names "file-system writes outside the app data dir" as HIGH-risk. The roadmap request names "file-system writes" in general. | This roadmap flags **any** task that writes user files as a HIGH-risk candidate, data dir included. | The stricter reading is safer. The Planner can still compute a lower level with the approval gate. |
| D7 | The roadmap request says branch `feat/<slug>`. CONTRIBUTING.md also allows `fix/` and `chore/`. | Feature tasks use `feat/<slug>`. Tooling, CI, packaging, docs and release tasks use `chore/<slug>`. Change-assurance fixes use `fix/<slug>`. | Matches both documents. The branch type follows the Conventional Commit type of the work. |
| D8 | The KB and ADR say file access uses **custom Rust commands with a runtime scope**, not the Tauri fs plugin's static scopes. FEATURES does not say this. | Adopted as an architecture rule (§IPC contract): every path is checked in Rust against the registered roots plus the data dir. | An editor must open arbitrary user-chosen paths. Static capability scopes cannot express that (KB §f). |
| D9 | The `kb-feature-spec` plan r1 ran without a separately recorded approval (direct owner request). | Not repeated: every backlog task requires `plan.rN.approved.json` before the Executor edits anything. A retroactive approval for `kb-feature-spec` is an owner action (see its REVIEW.md). | Keeps the audit trail honest. |
| D10 | FEATURES milestone M1 is large (26 features; 30 after D12 and D13). | M1 is kept as one milestone but closes with `m1-mvp-release` as its integration gate. Tasks inside M1 are ordered so the explorer, editor and terminal can be demoed incrementally. | Keeps the MVP definition from FEATURES while staying verifiable. |
| D11 | CI needs the workflow validator (Python + jsonschema). project-context.md uses a local `.venv`. | CI installs `jsonschema>=4.23` in its own job and validates every `WORKFLOW_HANDOFFS/**/*.json` structurally (without `--check-files` for reports whose plans await approval). | Validator prerequisites are workflow tooling, not an application dependency. |
| D12 | The owner asked on 2026-12-05 for Notepad++-like text conversions (e.g. Base64 ↔ text). FEATURES had no such group. | Added FEATURES TX-01…TX-09 (KB §n). Base64, URL and the framework are Must in M1 (`m1-text-conversions`); the rest is Should/Could in M2 (`m2-text-conversions-extra`); SAML decoding is Won't. Evolution EV-001 of task `roadmap` (change-assurance). | Base64 ↔ text is the owner's named example, so it belongs in the MVP; the other conversions refine it. |
| D13 | The owner asked on 2026-12-05 to log all activity from the start, for debugging and for checking manual test sessions: file contents, typed text, clipboard, terminal I/O and environment included, but no passwords, usernames or session tokens; local only, never uploaded. FEATURES had no logging feature. | Added FEATURES DG-01 (Must, M0, `m0-activity-log`) and DG-02 (Should, M1, `m1-log-access`) and the §Logging architecture rule: every later task logs its user-visible actions through the logging module, and content only through its content API (redaction, size caps, setting). Evolution EV-002 of task `roadmap`. | Logging must exist before the editor and terminal so their events are captured from the first build. |
| D14 | The owner asked on 2026-12-09, after T20, for an intermediate branch: `main` = PROD, `env/dev` = SYST TEST, feature branches cut from `env/dev`. Until then every task was squash-merged into `main`. | Task branches start from `env/dev` and are squash-merged into it; a pull request `env/dev` → `main` with a merge commit promotes to PROD, then `env/dev` is fast-forwarded; hotfixes go from `main` and are merged back (suspended by the owner on 2026-12-23: every fix goes through `env/dev`; reasons, and what happens if one is needed, in CONTRIBUTING §Branches). CI runs on both branches (perf on `main` only); `env/dev` is the default branch; `.githooks/pre-push` refuses direct pushes to both. Task `env-dev-branching` (CONTRIBUTING §Branches). | Finished tasks are tested together before they reach what is released, and teams can work on modules in parallel (module architecture: next task, issue #31). |
| D15 | The owner asked on 2026-12-11 for a modular structure so that teams can own confined modules and test only integration and non-regression between them, and decided the layers FE → gateway → lib-BE4FE → core, BE4FE modules that communicate only through the core, and the Session contents. The code was one Rust crate with commands in `lib.rs` and `dialog.rs`, and 7 module dependencies broke those layers. | ADR-0002 in [ARCHITECTURE.md](ARCHITECTURE.md); `npm run check:layers` in `npm run verify` with a baseline of the 7 violations that may only shrink; refactor tasks A1–A4 ([Architecture refactor](#architecture-refactor)) before T21, then native file dialogs as the first module built under the rules. Task `arch-module-boundaries`. | Boundaries that a tool checks hold when several people work in parallel; a baseline lets the check start today without a big-bang refactor. |
| D16 | The owner asked on 2026-12-12 for colored file and folder icons in the explorer, git status, GitHub/GitLab accounts with project and commit-history browsing in a graphical section, Claude chat in the app and Claude Code from its terminal. FEATURES listed "Git integration UI" as Won't. | Evolution EV-003: FX-06 `m1-file-icons` (M1, after `m1-themes`), SC-01 `m2-git-status` (M2), AI-02 as a profile in `m2-terminal-profiles`, and a new milestone M4 Integrations: `m4-git-history`, `m4-git-accounts`, `m4-remote-history`, `m4-claude-chat`; KB §p; Architecture §Credentials. | Icons need the themes' colors; read-only local status needs no account; network and credentials come after v1.0 and under one rule, so no secret ever reaches settings or logs. |
| D17 | At the check of `m1-themes` (2026-12-12) the owner found the window's title bar light under dark themes, with the Wayland "W" icon: on KDE Wayland KWin draws it in the system's colors. | Task T70 `m1-title-bar` (feature UI-03, M1): a title bar drawn by the app in the theme's colors on Linux and Windows, native buttons kept on macOS, the setting `window.titleBarStyle` to use the system's bar from the next start (KWin Wayland cannot add it to an open window, found at the owner's check of S6); at the owner's check after its S2 the Settings drop-down (a native list in GTK colors) was redrawn by the app too. | The window follows the selected theme from top to bottom, as the owner asked ("falla abbinata al tema che si seleziona in app"). |
| D18 | At the check of `m1-themes` (2026-12-12) the owner asked to make syntax color palettes in the app: colors per category (member-access operators, variables, classes, their own functions, operators, primitive types…) for light and dark, per language, with export and import of a file. FEATURES had no such feature; TH-03 imported only whole VS Code themes, in M2. | Evolution EV-004: TH-04 (Must, M1), task T71 `m1-syntax-palettes` right after `m1-title-bar`; about 30 categories, general plus per-language exceptions, a palette used over any color theme or saved as one theme family's adjustments (owner: "Entrambe"), export and import including a VS Code theme's syntax colors; TH-03 and T52 narrowed to whole-theme import; KB §q. | The owner chose M1 right after the title bar; the categories come from what CodeMirror's parsers tell apart (KB §q), so the editor offers only colors that can be shown. |
| D19 | Planning `m1-suggest-save-format` (2026-12-14): the app has no untitled documents (every document has a path), so the suggestion's "untitled buffer" case could not happen. | The owner chose a separate task: T72 `m1-untitled-files` (M1, before `m1-mvp-release`) adds New Untitled File (Ctrl+N) and reuses the suggestion; T30 covers files without an extension or with a language chosen by hand, Rename renaming on disk. | Keeps T30 small and leaves untitled documents, which change the documents model, to their own plan. |

## Architecture

### Module boundaries

The module architecture (ADR-0002, task `arch-module-boundaries`) is in [ARCHITECTURE.md](ARCHITECTURE.md): four layers FE → gateway → lib-BE4FE → core, FE sub-layers shell, features and platform, the Session, the module map and the rules that `npm run check:layers` checks. The tree that used to be here was the M0 plan; it no longer matched the code. The refactor that brings the code to the target is [Architecture refactor](#architecture-refactor) (A1–A4).

Rules that stay:

- The UI never touches the file system or processes directly; only `lib/ipc` calls the backend.
- The backend holds no UI state, only resources: PTY sessions, watchers and the scope registry.
- Pure logic (detection, outline model, epoch, rules engine, diff canonicalisation) has no Tauri dependency, so it can be unit-tested in Vitest.

### Frontend ↔ native IPC contract

- **Transport:** Tauri commands (request/response, JSON-serialisable, async) for actions. Events or channels for streams (KB S5). Rust types use `serde(rename_all = "camelCase")`. TS types live in `src/lib/ipc/types.ts` and are kept in sync. A contract test calls every command with a fixture.
- **Errors:** every command returns `Result<T, IpcError>`, where `IpcError = { code: "NotFound" | "PermissionDenied" | "OutOfScope" | "Exists" | "InvalidName" | "Encoding" | "Io" | "Pty" | "Internal", message, path? }`. The UI maps codes to i18n messages.
- **Scope:** each path argument is canonicalised in Rust. It must sit inside a registered workspace root, inside the data dir, or be a path the user explicitly picked in an OS dialog during this session. Anything else returns `OutOfScope`.

| Command / event | Direction | Payload → result |
| --- | --- | --- |
| `get_app_info` | UI→core | → `{version, os, dataDir, dataDirIsPortable}` |
| `read_settings` / `write_settings` | UI→core | `{file}` → JSON / `{file, json}` → `()` (atomic) |
| `register_roots` | UI→core | `{paths[]}` → canonical paths |
| `list_dir` | UI→core | `{path}` → `Entry[] {name, path, kind, size, mtime, hidden}` |
| `read_file` | UI→core | `{path, encoding?}` → `{text, encoding, hadBom, eol, isBinary, size}`, or `{largeFile:true}` |
| `read_file_chunk` | UI→core | `{path, offset, length}` → `{text, eof}` |
| `write_file` | UI→core | `{path, text, encoding, bom, eol}` → `{size, mtime}` |
| `create_entry` | UI→core | `{parent, name, kind}` → `Entry` |
| `rename_entry` / `trash_entry` | UI→core | `{path, newName}` / `{path}` → `()` (M2) |
| `search_files` | UI→core | `{roots, query, flags, include, exclude}` → streamed via channel `search://<id>` (M2) |
| `watch_start` / `watch_stop` | UI→core | `{root}` → `watchId`; event `fs://changed {watchId, paths[], kind}` |
| `pty_spawn` | UI→core | `{profile?, cwd, cols, rows}` → `ptyId`; channel `pty://<id>` output bytes |
| `pty_write` / `pty_resize` / `pty_kill` / `pty_ack` | UI→core | `{ptyId, data}` / `{ptyId, cols, rows}` / `{ptyId}` / `{ptyId, bytes}` |

### State management

- **Svelte stores per domain:** `layout`, `settings`, `workspace`, `documents`, `ui` (palette, dialogs), `terminal`, `theme`. Stores are the single source of truth for UI state. Components only read them and call actions.
- **DocumentManager** owns one CodeMirror `EditorState` per open document: `{id, path?, languageId, languageSource (override|detected), encoding, bom, eol, dirty, largeFile}`. Views attach to and detach from states, so tab switches and split views keep undo history.
- **Persistence:**
  - Settings, keybindings, themes, rules and snippets are files in the data dir.
  - Per-workspace UI state lives in `data/state/<hash>.json`.
  - Backups live in `data/backups/`.
  - Every write goes through the backend atomically: temp file, then rename.

### Portable settings layout

Data-dir resolution order, first usable wins:

1. `--data-dir <path>` CLI argument.
2. `SEMOLA_DATA_DIR` environment variable.
3. `<exe dir>/data/` on Windows and Linux (AppImage: the directory containing the `.AppImage`), or `<dir containing Semola Code.app>/semola-code-data/` on macOS. Used if it exists, or if it can be created and written.
4. Otherwise the OS config dir (`%APPDATA%\SemolaCode`, `~/Library/Application Support/SemolaCode`, `$XDG_CONFIG_HOME/semola-code`), with a non-portable warning in the status bar.

```text
data/
  settings.json            user settings (schema: src/lib/settings/schema.json)
  keybindings.json         user keybinding overrides (M2)
  formatting-rules.json    user formatting rules (schema-validated, versioned)
  themes/*.json            user and imported themes
  snippets/<langId>.json   user snippets (M2)
  state/<workspace>.json   layout, open tabs, cursors (per workspace)
  backups/                 hot-exit backups of unsaved buffers (M2)
  recent.json              the last project (written and read by Rust alone)
  window.json              size and place of the window (written and read by Rust alone)
  session.json             terminal tabs, values of the epoch converter
  logs/                    activity logs, one per launch (see §Logging)
  logs/terminal/           terminal session logs (input and output)
```

Workspace files are `*.semola-workspace` JSON: `{ "folders": [{"path","name"}], "settings": {} }`. They are stored wherever the user saves them, and relative paths are supported.

### Logging

Introduced by `m0-activity-log` (D13, KB §o). It applies to every later task.

- **Module.** Rust: `log` macros through `tauri-plugin-log` with a `Folder` target at `<data>/logs/`, never the OS default `LogDir` (it is outside the portable data dir). Front end: `src/lib/log.ts`, a thin wrapper over `@tauri-apps/plugin-log`; components never call the plugin directly.
- **Events.** Names `<area>.<action>` (e.g. `file.save`, `command.run`, `convert.base64.decode`), with outcome and duration. Each task plan lists the events it adds; review checks them.
- **Content.** File text, editor changes, clipboard text, terminal I/O and the environment go only through the content API (`log_content` in Rust, `logContent` in TS). It applies the `log.captureContent` setting (default on), the 1 MB per-event cap and the redaction filter.
- **Redaction** runs in Rust on every line before writing. It replaces credential-like environment values, the OS account name (`<user>`), credential key/value pairs, `Authorization`/`Cookie` headers, URL userinfo, JWTs, well-known token prefixes, and terminal input after a password prompt. It is best effort; its table of samples is part of the regression suite.
- **Retention.** Per-file size cap; cleanup of logs older than 14 days, beyond 20 files or beyond 500 MB in total. Level `info` by default; `debug` via setting, `--log-level` or `SEMOLA_LOG`.
- **Privacy.** Logs never leave the machine: no upload or telemetry code. The README explains what is logged, the redaction limits and how to delete the logs.

### Credentials

Introduced by evolution EV-003 (D16, KB §p). It applies to `m4-git-accounts`, `m4-remote-history`, `m4-claude-chat` and every later task that holds a secret.

- **Storage.** Tokens and API keys live only in the OS credential store: Windows Credential Manager, macOS Keychain, Linux Secret Service, through `keyring` or `keyring-core` with the native store crates. Never in `settings.json`, workspace files, the data dir, logs or the clipboard.
- **Flow.** Sign-in uses the providers' device flows, so the app ships no client secret; signing out deletes the stored secret.
- **Use.** A secret is read in Rust only for the call that needs it and never crosses the IPC boundary to the front end; network calls go only to the service the secret belongs to.
- **Logging.** Events record the provider and the outcome, never the secret; the DG-01 redaction (session tokens, `Authorization` headers, known token prefixes) stays as a second line of defence.

### Extension points

These are data-only extension points; no third-party code is loaded at runtime.

| Point | Format | Location | Introduced by |
| --- | --- | --- | --- |
| Themes | VS Code color-theme JSON subset (`type`, `colors`, `tokenColors`) | bundled `src/themes/`, user `data/themes/` | `m1-themes`, `m2-theme-import` |
| Grammars / languages | Language registry entries (id, extensions, filenames, interpreters, loader key) + `files.associations` setting. New highlighters are added in code only. | `src/lib/languages/registry.json`, settings | `m1-language-registry` |
| Formatting rules | `formatting-rules.json` (JSON Schema, `version: 1`) | `data/` | `m2-formatting-rules-engine` |
| Snippets | VS Code-style snippet JSON per language | `data/snippets/` | `m2-snippets` |
| Keyword lists | JSON per language id | `src/lib/languages/keywords/` | `m1-autocomplete-basic` |

## Quality gates

| Gate | Command (proposed until M0) | Where |
| --- | --- | --- |
| Lint | `npm run lint` (ESLint + svelte plugin) · `cargo clippy --manifest-path src-tauri/Cargo.toml -- -D warnings` | PR CI, 3 OS |
| Format | `npm run format:check` (Prettier) · `cargo fmt --manifest-path src-tauri/Cargo.toml --check` | PR CI |
| Typecheck | `npm run typecheck` (svelte-check / tsc) | PR CI |
| Unit tests | `npm run test -- --run` (Vitest) · `cargo test --manifest-path src-tauri/Cargo.toml` | PR CI, 3 OS |
| E2E smoke | `npm run test:e2e` (WebDriver via tauri-driver; macOS WKWebView driver support **UNVERIFIED**, fallback: Rust-side smoke + manual macOS checklist) | PR CI on Linux and Windows; macOS per milestone |
| Performance | `npm run perf:check` | CI on main and release tags |
| Workflow artifacts | `.venv/bin/python skills/agent-workflow/validate_handoff.py <file>` for each new handoff | PR CI (Python job) |
| Build matrix | `npm run tauri build` (debug on PR, release on tag) on `windows-latest`, `macos-latest` (arm64 + x64 target), `ubuntu-22.04` | CI |

**Performance budgets.** Confirmed by the owner on 2026-12-07 in `m0-perf-baseline` from real measurements; method, baselines and the decision note are in [PERFORMANCE.md](PERFORMANCE.md). Measurement method: median of 5 runs, release build, empty workspace (no file open: the app has no empty buffer at startup yet), 10 % tolerance. The values live in `scripts/perf/budgets.json`, and `npm run perf:check` checks them.

| Metric | Linux x64 | macOS arm64 | Windows x64 |
| --- | --- | --- | --- |
| Cold start to interactive workbench (`workbench.ready`) | ≤ 1500 ms | ≤ 2000 ms | ≤ 1500 ms |
| Idle RAM (RSS), whole process tree, after 10 s | ≤ 475 MiB | ≤ 240 MiB | ≤ 350 MiB |
| Portable artifact size (compressed, without bundled WebView2) | ≤ 15 MiB; AppImage (bundles WebKitGTK) ≤ 90 MiB | ≤ 15 MiB | ≤ 15 MiB |
| Open a 10 MB text file (proposal, not measured yet) | ≤ 2 s | ≤ 2 s | ≤ 2 s |

Basis: the baselines of 2026-12-07 rounded up, so that today's build passes and growth beyond about 10–15 % warns. The first proposals (150 MB idle RAM on Linux and macOS, 1.0 s cold start on Linux) came from the third-party empty-app figures in KB S13, which most likely counted the main process only. Lowering the RAM budgets is a goal for later optimisation tasks. The check warns until three CI runs in a row are within budget, then fails (PERFORMANCE.md, "Warn, then fail").

**Regression suite.** `fill-project-context-regression` writes this into project-context.md after M0:

```sh
npm ci
npm run verify          # = lint + format:check + typecheck + test (Vitest) + cargo fmt --check + clippy + cargo test
npm run test:e2e        # smoke suite
npm run perf:check      # budgets (warn-only until 3 green runs, then failing)
.venv/bin/python skills/agent-workflow/validate_handoff.py skills/agent-workflow/handoff.example.json --check-files
```

## Git flow per task

1. Branch from up-to-date `env/dev` (SYST TEST; `main` is PROD, D14): `feat/<slug>`, `chore/<slug>` for tooling, CI, docs and release, or `fix/<slug>` for change-assurance (see D7).
2. The first commit holds the task's workflow artifacts: `docs(workflow): add <slug> brief, prompt and plan`. Then `plan.rN.approved.json`, once the human approves.
3. One approved step = one Executor invocation = one atomic Conventional Commit, for example `feat(explorer): add create-entry command`. The step's report JSON goes in the same commit.
4. The repository hooks stay active (`core.hooksPath=.githooks`). Commits and pushes use only the no-reply identity. No force-push.
5. After the last step: push the branch and open a PR. The PR body lists the task's acceptance criteria as a checklist, each with its evidence (report paths, CI links). The PR gets a code review before the merge (CONTRIBUTING §Workflow rules, rule 7). Squash-merge into `env/dev` once the review's serious findings are fixed (or deferred by the owner under rule 7), CI is green, the owner approves and, right before the merge, `scripts/ci/check_reviewed_files.py origin/env/dev` exits 0 on the commit to merge (CONTRIBUTING §Branches). The squash subject is the task's Conventional Commit summary.
   - Promotion to `main` (PROD) is a separate pull request `env/dev` → `main`, merged with a merge commit when the owner decides and `check_review.py pending` exits 0 on the commit to merge (no deferred or unsettled review finding); then `env/dev` is fast-forwarded to `main` (CONTRIBUTING §Branches).
6. Any later fix to a merged task: new `fix/<slug>` branch from `env/dev` (also when urgent: no hotfixes from `main` for now, CONTRIBUTING §Branches), same slug, `skills/change-assurance/SKILL.md` path (baseline → change → post → certify).


## Milestones and tasks

| Milestone | Goal | Tasks |
| --- | --- | --- |
| **M0 Skeleton** | Runnable Tauri app with workbench layout and a plain editor, portable data dir, activity log, CI on 3 OS, per-OS portable artifacts, measured performance baseline. | 9 |
| **M1 MVP** | Daily-usable editor: multi-root explorer with file icons, tabs, highlighting and detection, themes, terminal, JSON/XML outline, epoch converter, save-format suggestion, basic autocomplete, text conversions (Base64, URL), log access, IT/EN UI. | 31 |
| **M2 Full** | Formatter + user-defined rules (engine and UI), JSON/XML/text comparator, split view, session restore, search, snippets, theme import, terminal profiles (with Claude Code), git status, more text conversions, language-aware auto-correction. | 25 |
| **M3 Later** | Optional extras: minimap, .code-workspace import, external formatter hook, LSP client. | 4 |
| **M4 Integrations** | Git history with a graph, GitHub/GitLab accounts and remote history, Claude chat (EV-003, 2026-12-12). | 4 |

### M0 — Skeleton

**Goal.** Runnable Tauri app with workbench layout and a plain editor, portable data dir, activity log, CI on 3 OS, per-OS portable artifacts, measured performance baseline.

**Demo script.**

1. Download the Linux AppImage / Windows zip / macOS zip from the draft release; unzip to a USB stick folder; launch without admin rights.
2. Window shows activity bar, sidebar, editor, bottom panel, status bar; toggle sidebar (Ctrl/Cmd+B) and panel (Ctrl/Cmd+J).
3. Open a text file, edit, undo/redo, save; confirm `data/settings.json` was created next to the executable.
4. Open `data/logs/`: the session log shows the launch, the file open and save with the file text, and the edits; a `GITHUB_TOKEN` set before launch appears as `[REDACTED]`, the account name as `<user>`.
5. Show the CI run (3 OS green) and docs/PERFORMANCE.md.

**Acceptance criteria.**

- CI green on windows-latest, macos-latest, ubuntu-22.04.
- Draft release contains portable artifacts for the 3 OS with SHA-256 sums.
- No file written outside the data dir during the demo (checked with a fresh profile).
- Cold start and idle RAM measured per OS and recorded; budgets confirmed or revised by owner decision.
- project-context.md regression commands filled (no `TBD after M0`).
- Activity log written under `data/logs/` from the first launch; redaction sample tests pass.

#### T01 `m0-tauri-scaffold` — Tauri 2 + Svelte + TypeScript scaffold

Risk: **HIGH-risk candidate — new dependencies (Tauri, Svelte, Vite, ESLint, Vitest, Rust crates)**. Features: UI-01 (host only). Expected plan size: 5 steps. Branch: `chore/m0-tauri-scaffold`.

```text
TASK REQUEST — paste into Promptizer
Slug: m0-tauri-scaffold
Intent: Create the runnable application skeleton: Tauri 2 shell (src-tauri/), Svelte + TypeScript front end (src/), and the developer toolchain (lint, format, typecheck, unit tests for TS and Rust).
Task class: substantial
Context: Stack per docs/STACK_DECISION.md (ADR-0001). Architecture and module layout per docs/ROADMAP.md §Architecture. Repo has no application code yet. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-tauri-scaffold/.
Constraints: Pin exact versions and commit lockfiles (package-lock.json, Cargo.lock). Record each new dependency with license in docs/DEPENDENCIES.md. Empty window titled 'Semola Code'. Strict CSP, no remote content. npm scripts: dev, build, lint, format:check, typecheck, test, verify. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m0-tauri-scaffold, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: `npm run verify` output (lint, format:check, typecheck, vitest, cargo fmt/clippy/test all green); screenshot or log of the window launching on the developer OS; docs/DEPENDENCIES.md listing every added package with license.
Out of scope: CI, packaging, any editor feature, portable data dir. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: none
Narrowest verification: npm run verify (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: new dependencies (Tauri, Svelte, Vite, ESLint, Vitest, Rust crates)
```

#### T02 `m0-portable-data-dir` — Portable data directory and settings file

Risk: **HIGH-risk candidate — file-system writes**. Features: PL-01. Expected plan size: 4 steps. Branch: `feat/m0-portable-data-dir`.

```text
TASK REQUEST — paste into Promptizer
Slug: m0-portable-data-dir
Intent: Resolve the portable data directory and read/write settings.json from it; expose get_data_dir/read_settings/write_settings IPC commands.
Task class: substantial
Context: Resolution order defined in docs/ROADMAP.md §Portable settings layout. KB §a decisions 1-2. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-portable-data-dir/.
Constraints: Never write to the OS user profile unless the fallback is used, and then show a warning. Atomic writes (temp file + rename). Unit tests for every resolution branch using temp dirs. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m0-portable-data-dir, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust unit tests for resolution order (--data-dir, SEMOLA_DATA_DIR, exe-adjacent data/, macOS beside-.app dir, read-only fallback); settings round-trip test.
Out of scope: Settings layering and UI (m1-settings-layering), session files. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-tauri-scaffold
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml data_dir (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: file-system writes
```

#### T03 `m0-activity-log` — Activity log with content capture and redaction

Risk: **HIGH-risk candidate — new dependencies; file-system writes; sensitive data at rest**. Features: DG-01. Expected plan size: 6 steps. Branch: `feat/m0-activity-log`.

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

#### T04 `m0-workbench-layout` — Workbench layout shell

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: UI-01. Expected plan size: 4 steps. Branch: `feat/m0-workbench-layout`.

```text
TASK REQUEST — paste into Promptizer
Slug: m0-workbench-layout
Intent: Build the static workbench: activity bar, collapsible left sidebar, tabbed editor area placeholder, bottom panel with tab strip, status bar; resizable splitters.
Task class: substantial
Context: UX reference VS Code/Xcode (KB §a, S65). Layout store per docs/ROADMAP.md §State management. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-workbench-layout/.
Constraints: No third-party layout library unless justified in the plan. Keyboard toggles: sidebar Ctrl/Cmd+B, panel Ctrl/Cmd+J. Strings go through a t() stub so m1-i18n-foundation can translate them. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m0-workbench-layout, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest component tests for layout store (toggle, resize clamp); e2e smoke screenshot showing the five regions.
Out of scope: Real content in sidebar/panel; persistence of sizes (m1-layout-persistence). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-tauri-scaffold
Narrowest verification: npm run test -- --run layout (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: none expected
```

#### T05 `m0-editor-core` — CodeMirror 6 editor with open/save

Risk: **HIGH-risk candidate — new dependencies (@codemirror/*); file-system writes; tauri-plugin-dialog**. Features: ED-01, ED-02. Expected plan size: 5 steps. Branch: `feat/m0-editor-core`.

```text
TASK REQUEST — paste into Promptizer
Slug: m0-editor-core
Intent: Mount a CodeMirror 6 editor in the editor area; open a file via the OS dialog and save it back through Rust read_file/write_file commands; undo/redo, line numbers, folding, bracket matching.
Task class: substantial
Context: KB §c (CodeMirror 6 chosen), IPC contract in docs/ROADMAP.md §IPC contract. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-editor-core/.
Constraints: UTF-8 only at this stage (encoding handled in m1-encoding-eol). Atomic save. Document model in src/lib/editor/documents.ts per §State management. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m0-editor-core, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests for read_file/write_file (atomic write, permission error mapping); vitest for document model; e2e smoke: open fixture, type, save, re-read bytes.
Out of scope: Tabs, highlighting, encodings, large files. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-workbench-layout, m0-portable-data-dir
Narrowest verification: npm run test:e2e -- --spec editor-open-save (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: new dependencies (@codemirror/*); file-system writes; tauri-plugin-dialog
```

#### T06 `m0-ci-pipeline` — GitHub Actions CI on Windows/macOS/Linux

Risk: **HIGH-risk candidate — CI configuration (build matrix)**. Features: PL-02. Expected plan size: 3 steps. Branch: `chore/m0-ci-pipeline`.

```text
TASK REQUEST — paste into Promptizer
Slug: m0-ci-pipeline
Intent: Add a CI workflow running `npm run verify` and a debug build on windows-latest, macos-latest and ubuntu-22.04 for every PR and push to main; plus a workflow-handoff validation job.
Task class: substantial
Context: Quality gates in docs/ROADMAP.md §Quality gates. AppImage GLIBC note: build Linux on Ubuntu 22.04 (KB S4). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-ci-pipeline/.
Constraints: Pinned action versions (commit SHA). Cache npm and cargo. No secrets required. Job names stable so they can become required checks. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m0-ci-pipeline, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Green CI run URL on the PR for all three OS jobs; workflow file passes `actionlint` (if available) or a YAML parse check.
Out of scope: Release artifacts (m0-portable-packaging), perf gates (m0-perf-baseline). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-editor-core
Narrowest verification: gh run list --branch chore/m0-ci-pipeline --limit 1
HIGH-risk triggers: CI configuration (build matrix)
```

#### T07 `m0-portable-packaging` — Per-OS portable artifacts on tag

Risk: **HIGH-risk candidate — cross-platform packaging; release step**. Features: PL-01, PL-02. Expected plan size: 5 steps. Branch: `chore/m0-portable-packaging`.

```text
TASK REQUEST — paste into Promptizer
Slug: m0-portable-packaging
Intent: Produce portable artifacts on tag v*: Windows x64 zip (bare exe + data/ placeholder), Windows zip with fixed WebView2 runtime (spike result decides if shipped), macOS arm64+x64 zipped .app, Linux x64 AppImage + tar.gz; attach to a draft GitHub Release.
Task class: substantial
Context: KB §b portable packaging; STACK_DECISION risks R1, R7, R8. Tauri bundler produces installers by default; portable layout must be assembled. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-portable-packaging/.
Constraints: Spike first: verify the bare Tauri exe starts on a clean Windows 11 VM and record the result in docs/STACK_DECISION.md (Status update). Release is a draft only; publishing needs explicit owner action. No code signing in this task. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m0-portable-packaging, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Draft release with 4-5 artifacts and SHA-256 sums; spike log for Windows bare exe; each artifact launched once on its OS (owner manual check list).
Out of scope: Code signing/notarization, auto-update, installers. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-ci-pipeline
Narrowest verification: gh release view <tag> --json assets
HIGH-risk triggers: cross-platform packaging; release step
```

#### T08 `m0-perf-baseline` — Cold-start and idle-RAM measurement + budgets

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: PL-03. Expected plan size: 4 steps. Branch: `chore/m0-perf-baseline`.

```text
TASK REQUEST — paste into Promptizer
Slug: m0-perf-baseline
Intent: Add a repeatable measurement script (cold start to first editable editor, idle RAM of the whole process tree after 10 s, artifact size) and record per-OS baselines; turn the budgets in §Quality gates into a CI check with tolerance.
Task class: substantial
Context: Budgets are proposals pending these measurements (docs/ROADMAP.md §Quality gates). STACK_DECISION risks R2, R3. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-perf-baseline/.
Constraints: App emits a 'ready' timestamp when the editor is focusable; script reads it. Measurements: 5 runs, report median. CI gate warns (not fails) until three green runs exist, then fails. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m0-perf-baseline, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: docs/PERFORMANCE.md table per OS (median of 5); CI job output; decision note if a budget is changed.
Out of scope: Optimisations. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-portable-packaging
Narrowest verification: npm run perf:check (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: none expected
```

#### T09 `fill-project-context-regression` — Fill regression-suite commands in project-context.md

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: — (enabling task). Expected plan size: 2 steps. Branch: `chore/fill-project-context-regression`.

```text
TASK REQUEST — paste into Promptizer
Slug: fill-project-context-regression
Intent: Replace `<TBD after M0 skeleton>` in project-context.md with the real regression-suite commands established in M0 (§Quality gates → Regression suite).
Task class: small_change
Context: project-context.md Safety and Preservation section; commands defined by m0-tauri-scaffold, m0-ci-pipeline, m0-perf-baseline. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/fill-project-context-regression/.
Constraints: Only that bullet changes. Every command listed must have been run green on main once; paste its output tail as evidence. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/fill-project-context-regression, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Diff of project-context.md limited to the regression bullet; output of each command.
Out of scope: Any other project-context change. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-perf-baseline
Narrowest verification: grep -c 'TBD after M0' project-context.md  # expect 0
HIGH-risk triggers: none expected
```

### M1 — MVP

**Goal.** Daily-usable editor: multi-root explorer, tabs, highlighting and detection, themes, terminal, JSON/XML outline, epoch converter, save-format suggestion, basic autocomplete, text conversions (Base64, URL), log access, IT/EN UI.

**Demo script.**

1. Open two folders as roots; create `.env.local`, `Dockerfile`, `notes/today.md` from the explorer.
2. Paste JSON into an untitled tab: language switches to JSON, outline appears; click a nested key, cursor jumps; save suggests `.json`.
3. Open an XML file, navigate via outline; switch theme Semola Classic Dark; switch UI to Italian.
4. Open the terminal, run `git --version`/`dir`; open the Epoch tool, paste 1733313600123456789 (ns), change zone to Asia/Tokyo.
5. Type in a Python file: keyword completions appear; regex find/replace; multi-cursor edit.
6. Open a 100 MB generated file: large-file banner, UI responsive.
7. Select `perché`, run "Convert: Base64 encode" (`cGVyY2jDqQ==`), undo, then decode `w6g=` to `è`; decode `@@@` (error shown, text unchanged); URL-encode `a b&c` (`a%20b%26c`).
8. Run "Add log marker…" with `TEST 1 start`, repeat step 7, then "Open logs folder": the marker and the step's events are in the current log.
9. Make a syntax palette: function calls orange, a Python exception for keywords; a Python file shows both, a JavaScript file only the first; export it, delete it, import the file back.

**Acceptance criteria.**

- All M1 tasks PASS with reports; regression suite green on 3 OS.
- Every M1 Must feature demonstrable in the script above.
- Perf budgets met on 3 OS.
- IT and EN catalogs complete (parity test).
- Draft release v0.1.0 exists.

#### T10 `m1-i18n-foundation` — i18n catalogs EN/IT

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-15. Expected plan size: 4 steps. Branch: `feat/m1-i18n-foundation`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-i18n-foundation
Intent: Introduce the i18n layer: EN (default) and IT catalogs, t() with interpolation, locale setting, CodeMirror phrases translation (KB S17); convert all existing UI strings.
Task class: substantial
Context: KB §a i18n; ED-15. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-i18n-foundation/.
Constraints: Catalogs are JSON under src/lib/i18n/locales/. A test fails if a key exists in one locale only or if UI source contains a hard-coded user-facing string outside t() (lint rule or test). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-i18n-foundation, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: catalog parity test, interpolation test; screenshot in IT.
Out of scope: Other languages. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-workbench-layout
Narrowest verification: npm run test -- --run i18n (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T11 `m1-settings-layering` — Layered settings model

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-11. Expected plan size: 4 steps. Branch: `feat/m1-settings-layering`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-settings-layering
Intent: Implement settings resolution default < user < workspace < language-specific with schema validation and change events.
Task class: substantial
Context: KB §a settings (S68); data dir from m0-portable-data-dir. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-settings-layering/.
Constraints: Settings schema in src/lib/settings/schema.json is the single source for defaults and UI. Objects merge, primitives/arrays replace. Invalid user values fall back to default with a visible warning. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-settings-layering, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest table tests for precedence and merge rules; schema validation tests.
Out of scope: Settings UI. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-portable-data-dir
Narrowest verification: npm run test -- --run settings (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T12 `m1-settings-ui` — Settings UI

Risk: **HIGH-risk candidate — file-system writes**. Features: ED-11. Expected plan size: 3 steps. Branch: `feat/m1-settings-ui`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-settings-ui
Intent: Settings editor generated from the schema with search, plus 'Open settings.json'.
Task class: substantial
Context: m1-settings-layering schema. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-settings-ui/.
Constraints: Labels and descriptions via i18n keys. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-settings-ui, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest component tests; e2e: change tab size in UI, verify settings.json.
Out of scope: Keybinding editor. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-settings-layering, m1-i18n-foundation
Narrowest verification: npm run test:e2e -- --spec settings-ui (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes
```

#### T13 `m1-command-palette` — Command registry, palette and default keybindings

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-08, ED-09. Expected plan size: 4 steps. Branch: `feat/m1-command-palette`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-command-palette
Intent: Command registry (id, title i18n key, handler, when), fuzzy command palette (Ctrl/Cmd+Shift+P), default per-OS keymap.
Task class: substantial
Context: KB §a; ED-08, ED-09. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-command-palette/.
Constraints: Every user action added later must register a command. Keymap is data (JSON) so ED-10 can override it. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-command-palette, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: fuzzy ranking, keymap per OS, conflict detection; e2e: run a command from the palette.
Out of scope: User overrides (m2-keybinding-overrides). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-i18n-foundation
Narrowest verification: npm run test -- --run commands (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T14 `m1-log-access` — Log access commands and settings

Risk: **HIGH-risk candidate — file-system writes**. Features: DG-02. Expected plan size: 3 steps. Branch: `feat/m1-log-access`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-log-access
Intent: Commands "Open logs folder", "Copy current log path" and "Add log marker…" (user text written to the current log, for manual test sessions); "Full log" status-bar indicator while content capture is on; log level and content capture in the settings UI.
Task class: substantial
Context: KB §o decision 8; DG-02; docs/ROADMAP.md §Logging. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-log-access/.
Constraints: Markers go through the logging module (redaction applies); opening the folder uses the OS opener on the data-dir path only; labels in EN and IT catalogs. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-log-access, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest for the commands; e2e: marker appears in the current log file.
Out of scope: An in-app log viewer. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-settings-ui, m1-command-palette
Narrowest verification: npm run test -- --run log-access (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes (log markers)
```

#### T15 `m1-tabs-documents` — Document manager and tabs

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-06, ED-02. Expected plan size: 5 steps. Branch: `feat/m1-tabs-documents`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-tabs-documents
Intent: Multiple open documents with one EditorState each; tab strip with dirty marker, reorder, close/close others, preview tab; close-with-unsaved prompt.
Task class: substantial
Context: §State management (DocumentManager). ED-06. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-tabs-documents/.
Constraints: Switching tabs preserves selection, scroll and undo history. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-tabs-documents, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest for DocumentManager; e2e: open 3 files, edit one, close prompts.
Out of scope: Split view, session restore. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-editor-core, m1-command-palette
Narrowest verification: npm run test -- --run documents (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T16 `m1-encoding-eol` — Encoding and EOL handling

Risk: **HIGH-risk candidate — new dependencies (encoding_rs, chardetng); file-system writes**. Features: ED-13, ED-14. Expected plan size: 5 steps. Branch: `feat/m1-encoding-eol`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-encoding-eol
Intent: Backend decodes files with BOM sniffing, UTF-8 validation and chardetng fallback (encoding_rs); returns encoding + EOL; save re-encodes and applies EOL; 'Reopen with encoding' and 'Change EOL' commands.
Task class: substantial
Context: KB §a (S66, S67); ED-13, ED-14. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-encoding-eol/.
Constraints: UTF-16 save needs a custom encoder (encoding_rs has none). Binary files (NUL in first 8 KB) open read-only with a notice. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-encoding-eol, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests over fixture files (UTF-8, UTF-8 BOM, UTF-16LE/BE, windows-1252, Shift_JIS, CRLF, mixed EOL).
Out of scope: Status bar UI (m1-status-bar). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-tabs-documents
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml encoding (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (encoding_rs, chardetng); file-system writes
```

#### T17 `m1-status-bar` — Status bar items

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-17. Expected plan size: 3 steps. Branch: `feat/m1-status-bar`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-status-bar
Intent: Status bar showing language, encoding, EOL, indentation, Ln/Col, selection count; each clickable to its picker/command.
Task class: small_change
Context: ED-17. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-status-bar/.
Constraints: Items register via a small API so later features can add items. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-status-bar, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest component tests; e2e click EOL item converts CRLF→LF.
Out of scope: Language picker logic (m1-language-picker). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-encoding-eol
Narrowest verification: npm run test -- --run statusbar (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T18 `m1-editing-essentials` — Multi-cursor and find/replace

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-03, ED-04. Expected plan size: 4 steps. Branch: `feat/m1-editing-essentials`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-editing-essentials
Intent: Enable and bind multi-cursor/column selection and the in-file find/replace panel with case, whole word, regex and preserve-case.
Task class: substantial
Context: KB §a (S64); ED-03, ED-04. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-editing-essentials/.
Constraints: Preserve-case replace is not built into CodeMirror (UNVERIFIED): implement as a replace transform with tests. Find panel strings translated. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-editing-essentials, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: preserve-case transform table; e2e: regex replace-all on fixture.
Out of scope: Search across files. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-tabs-documents
Narrowest verification: npm run test -- --run find (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T19 `m1-large-file-mode` — Large-file mode

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-16. Expected plan size: 4 steps. Branch: `feat/m1-large-file-mode`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-large-file-mode
Intent: Above a size threshold (setting, default 20 MB, PROPOSED) open in plain mode: no highlighting/outline/autocomplete, banner, chunked read; never block the UI.
Task class: substantial
Context: KB §a decision 4; ED-16. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-large-file-mode/.
Constraints: Threshold and behaviour validated with a 100 MB fixture generated at test time (not committed). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-large-file-mode, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: e2e: open generated 100 MB file, UI responsive (input latency check), banner visible; timing recorded.
Out of scope: Editing files larger than available memory. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-encoding-eol
Narrowest verification: npm run test:e2e -- --spec large-file (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T20 `m1-explorer-multiroot` — Multi-root project explorer

Risk: **HIGH-risk candidate — file-system writes (workspace file); path-scope security**. Features: FX-01. Expected plan size: 5 steps. Branch: `feat/m1-explorer-multiroot`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-explorer-multiroot
Intent: Explorer tree in the sidebar with multiple root folders (add/remove), lazy directory listing, open on click; save/load .semola-workspace files.
Task class: substantial
Context: KB §f (S40); FX-01. Runtime path scope enforced in Rust (§IPC contract). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-explorer-multiroot/.
Constraints: Rust list_dir returns entries sorted folders-first, case-insensitive; hidden files shown (setting). Roots registered into the backend allow-list; any path outside roots or the data dir is rejected. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-explorer-multiroot, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests for list_dir and scope enforcement (including ../ and symlink escape); e2e: add two roots, open file from each.
Out of scope: Create/rename/delete. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-tabs-documents
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml scope && npm run test:e2e -- --spec explorer (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes (workspace file); path-scope security
```

#### Architecture refactor

Four tasks bring the code to ADR-0002 ([ARCHITECTURE.md](ARCHITECTURE.md)) one layer at a time, before T21. Each removes baseline entries of `docs/architecture/baseline.json`; after A4 the baseline is empty. Then the native file dialogs (xdg-portal) are the first module built under the rules.

#### A1 `arch-core-crate` — Core crate and Session

Risk: **HIGH-risk candidate — path-scope security (Scope moves)**. Expected plan size: 4 steps. Branch: `chore/arch-core-crate` from `env/dev`.

```text
TASK REQUEST — paste into Promptizer
Slug: arch-core-crate
Intent: Cargo workspace under src-tauri; crate semola-core with the Session (data dir, scope with picked files and roots, open workspace, resolved settings, log context, startup arguments) and the primitives (IpcError, canonical paths and the scope check, fsutil, encoding, redaction, logging and the content API, data-dir resolution); the app crate uses it; AppState becomes the Session plus module resources.
Task class: substantial
Context: ADR-0002 in docs/ARCHITECTURE.md (D15). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/arch-core-crate/.
Constraints: semola-core depends on no other workspace crate and has no Tauri dependency except where the log plugin needs it; Scope keeps its tests, including ../ and symlink escapes. No behaviour change: every existing test and the end-to-end scripts pass unchanged. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/arch-core-crate from env/dev, PR into env/dev, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: cargo test of semola-core; npm run verify; check:layers with the baseline entries workspace → files and part of dialog → lib removed.
Out of scope: Gateway split (A2), BE4FE crates (A3). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: arch-module-boundaries
Narrowest verification: npm run verify
HIGH-risk triggers: path-scope security (Scope moves crate)
```

#### A2 `arch-gateway` — Gateway and generated IPC client

Risk: **HIGH-risk candidate — new dependency (binding generator); IPC contract**. Expected plan size: 5 steps. Branch: `chore/arch-gateway` from `env/dev`.

```text
TASK REQUEST — paste into Promptizer
Slug: arch-gateway
Intent: Every #[tauri::command] and event in a gateway module with no logic; dialog logic out of it; the TS types in src/lib/ipc generated from the Rust types (spike: ts-rs or specta, decided in the task's THINK); CI fails when the generated files are stale; a contract test calls every command with a fixture.
Task class: substantial
Context: ADR-0002 in docs/ARCHITECTURE.md (D15). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/arch-gateway/.
Constraints: The command names and payloads seen by the FE do not change; the generator's license goes in docs/DEPENDENCIES.md. No behaviour change: every existing test and the end-to-end scripts pass unchanged. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/arch-gateway from env/dev, PR into env/dev, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Contract test; stale-bindings check in CI; npm run verify; the baseline entry dialog → lib removed.
Out of scope: BE4FE crates (A3), FE contributions (A4). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: arch-core-crate
Narrowest verification: npm run verify
HIGH-risk triggers: new dependency; IPC contract
```

#### A3 `arch-be4fe-crates` — BE4FE crates

Risk: **HIGH-risk candidate — more than 10 files; file-system code moves**. Expected plan size: 5 steps. Branch: `chore/arch-be4fe-crates` from `env/dev`.

```text
TASK REQUEST — paste into Promptizer
Slug: arch-be4fe-crates
Intent: Crates files (with large files), workspace, settings, dialogs, logs, each depending only on semola-core; their cross-calls replaced by traits the core defines and events it publishes, wired by the app at start.
Task class: substantial
Context: ADR-0002 in docs/ARCHITECTURE.md (D15). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/arch-be4fe-crates/.
Constraints: A BE4FE crate never depends on another; each crate's tests run alone with a fake Session. No behaviour change: every existing test and the end-to-end scripts pass unchanged. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/arch-be4fe-crates from env/dev, PR into env/dev, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: cargo test per crate; npm run verify; check:layers with every Rust baseline entry removed.
Out of scope: FE contributions (A4). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: arch-gateway
Narrowest verification: npm run verify
HIGH-risk triggers: more than 10 files
```

#### A4 `arch-fe-contributions` — FE contributions and module-owned files

Risk: **HIGH-risk candidate — more than 10 files**. Expected plan size: 5 steps. Branch: `chore/arch-fe-contributions` from `env/dev`.

```text
TASK REQUEST — paste into Promptizer
Slug: arch-fe-contributions
Intent: Each FE feature registers its contributions (commands, keys, settings, texts, views) with the shell; the catalog, keymap, settings schema and locales split per module and merged with uniqueness tests; Workbench.svelte reduced to the host; editor no longer imports workspace; the log client moves into lib/ipc.
Task class: substantial
Context: ADR-0002 in docs/ARCHITECTURE.md (D15). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/arch-fe-contributions/.
Constraints: Command ids, keys, setting keys and texts do not change; the merged catalogs equal today's. No behaviour change: every existing test and the end-to-end scripts pass unchanged. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/arch-fe-contributions from env/dev, PR into env/dev, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Tests that the merged catalogs equal today's; npm run verify; the baseline empty.
Out of scope: New features. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: arch-be4fe-crates
Narrowest verification: npm run verify
HIGH-risk triggers: more than 10 files
```

#### T21 `m1-explorer-create` — Create file/folder with any extension

Risk: **HIGH-risk candidate — file-system writes**. Features: FX-02. Expected plan size: 4 steps. Branch: `feat/m1-explorer-create`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-explorer-create
Intent: New File / New Folder actions (context menu, toolbar, command) accepting any name including dotfiles and no extension; validate OS-reserved names; open new file in a tab.
Task class: substantial
Context: KB §f decision 3; FX-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-explorer-create/.
Constraints: Name validation shared between TS (instant feedback) and Rust (authoritative). Never overwrite an existing path. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-explorer-create, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests: reserved names on Windows rules, existing-path refusal; e2e: create `.env.local`, `Makefile`, `a.b.c.yaml`, folder `x/y`.
Out of scope: Rename/delete/move. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-explorer-multiroot
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml create_entry (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes
```

#### T22 `m1-file-watching` — File watching

Risk: **HIGH-risk candidate — new dependencies (notify, debouncer)**. Features: FX-04. Expected plan size: 4 steps. Branch: `feat/m1-file-watching`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-file-watching
Intent: notify-based watcher per root with debouncing and ignore globs; tree refresh; reload clean buffers, prompt for dirty ones.
Task class: substantial
Context: KB §f (S38); FX-04. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-file-watching/.
Constraints: Ignore .git, node_modules, target by default (setting). Fall back to PollWatcher when native watch fails. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-file-watching, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust test with temp dir events; e2e: external edit reloads clean buffer.
Out of scope: Search index. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-explorer-multiroot
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml watch (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (notify, debouncer)
```

#### T23 `m1-language-registry` — Language registry and detection

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: SX-02. Expected plan size: 4 steps. Branch: `feat/m1-language-registry`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-language-registry
Intent: Generated language registry (id, name, extensions, filenames, interpreters, loader key, preferred save extension) from Linguist languages.yml (MIT) trimmed to supported languages; detection pipeline override → filename → extension → shebang → content sniff → plain text.
Task class: substantial
Context: KB §d decisions 2-3; SX-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-language-registry/.
Constraints: Registry generation script is dev-only and its output is committed with the Linguist commit hash. Attribution in docs/DEPENDENCIES.md. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-language-registry, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest table test: ≥ 150 filename/extension/shebang cases → expected language id.
Out of scope: Highlighting packages. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-tabs-documents
Narrowest verification: npm run test -- --run detect (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T24 `m1-syntax-highlighting` — Syntax highlighting for ~50 languages

Risk: **HIGH-risk candidate — new dependencies (@codemirror/lang-*, legacy-modes)**. Features: SX-01. Expected plan size: 5 steps. Branch: `feat/m1-syntax-highlighting`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-syntax-highlighting
Intent: Lazy-load CodeMirror language support per registry entry (first-party lang-* packages + legacy-modes long tail); coverage report.
Task class: substantial
Context: KB §d decision 1; SX-01. Target list: top ~50 languages plus config/data formats (list fixed in the plan). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-syntax-highlighting/.
Constraints: Each language loads on first use (dynamic import). Bundle-size delta recorded. Coverage test asserts every registry entry resolves to a highlighter or is explicitly plain-text. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-syntax-highlighting, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Coverage report (n languages highlighted); bundle-size before/after; perf gate still green.
Out of scope: Themes, outline. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-language-registry
Narrowest verification: npm run test -- --run highlight-coverage (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (@codemirror/lang-*, legacy-modes)
```

#### T25 `m1-language-picker` — Manual language selection

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: SX-03. Expected plan size: 3 steps. Branch: `feat/m1-language-picker`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-language-picker
Intent: Language picker (status bar + command) and per-file association override persisted in workspace settings. A choice that differs from the detected language is a correction: it calls `learning.recordCorrection(learningKey(path, text), detected, chosen, text)` (src/lib/languages/learning.ts, m1-language-registry), so detection learns from it.
Task class: small_change
Context: SX-03. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-language-picker/.
Constraints: Override wins over detection everywhere (highlighting, outline, autocomplete, save suggestion). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-language-picker, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest; e2e: set .txt file to JSON, outline appears.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-syntax-highlighting, m1-status-bar, m1-settings-layering
Narrowest verification: npm run test -- --run language-picker (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T26 `m1-themes` — Theme engine and four bundled themes

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: TH-01, TH-02. Expected plan size: 5 steps. Branch: `feat/m1-themes`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-themes
Intent: Theme file format (VS Code theme JSON subset) → shell CSS variables + CodeMirror theme/HighlightStyle; bundle Semola Light/Dark (Google-like) and Semola Classic Light/Dark (Xcode-like), plus original palettes in the styles of the owner's examples (2026-12-12): GitHub Light/Dark Default, Solarized Light/Dark, Light/Dark Modern (the style of m1-syntax-highlighting's default colors, which become a theme) and Gruvbox Light/Dark; follow OS appearance.
Task class: substantial
Context: KB §k; TH-01, TH-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-themes/.
Constraints: Original palettes only. Contrast test: text/background ≥ 4.5:1 for editor foreground and comments (threshold UNVERIFIED, see KB). Themes are JSON under src/themes and in data/themes for user themes. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-themes, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: theme parser + contrast test; screenshots of four themes.
Out of scope: VS Code theme import UI (m2-theme-import). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-syntax-highlighting, m1-settings-layering
Narrowest verification: npm run test -- --run themes (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T27 `m1-terminal-backend` — PTY backend

Risk: **HIGH-risk candidate — terminal/PTY and process spawning; new dependencies (portable-pty)**. Features: TM-01. Expected plan size: 5 steps. Branch: `feat/m1-terminal-backend`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-terminal-backend
Intent: portable-pty session manager in Rust: spawn default shell per OS (§Architecture), write, resize, kill; stream output over a Tauri channel with watermark flow control.
Task class: substantial
Context: KB §e (S34, S35, S36); TM-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-terminal-backend/.
Constraints: Windows requires 10 1809+ (ConPTY). Login shell on macOS/Linux. Sessions killed on window close. No shell command strings from the front end other than profile path/args. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-terminal-backend, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust integration test spawning `echo` via the default shell on each CI OS; flow-control unit test.
Out of scope: UI. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-ci-pipeline
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml pty (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: terminal/PTY and process spawning; new dependencies (portable-pty)
```

#### T28 `m1-terminal-panel` — Terminal panel UI

Risk: **HIGH-risk candidate — new dependencies (@xterm/*); terminal/PTY**. Features: TM-01. Expected plan size: 4 steps. Branch: `feat/m1-terminal-panel`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-terminal-panel
Intent: xterm.js terminal in the bottom panel (fit, search, web-links, unicode11), connected to the PTY backend; copy/paste, theme colours, cwd = active root.
Task class: substantial
Context: KB §e decisions 2-3. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-terminal-panel/.
Constraints: WebGL addon off by default. Terminal created lazily on first open (startup budget). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-terminal-panel, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: e2e: open panel, run `echo semola`, see output on each CI OS.
Out of scope: Multiple terminals/profiles. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-terminal-backend, m1-themes
Narrowest verification: npm run test:e2e -- --spec terminal (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (@xterm/*); terminal/PTY
```

#### T29 `m1-outline-json-xml` — JSON/XML structure outline

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: OL-01, OL-02. Expected plan size: 5 steps. Branch: `feat/m1-outline-json-xml`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-outline-json-xml
Intent: Outline view in the sidebar built from the Lezer syntax tree for JSON and XML; click-to-jump selects the node; cursor movement highlights the node.
Task class: substantial
Context: KB §g; OL-01, OL-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-outline-json-xml/.
Constraints: Debounced refresh (300 ms, PROPOSED); disabled in large-file mode; tree model {label, kind, from, to, children}. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-outline-json-xml, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: tree model from fixtures (nested JSON, XML with attributes/namespaces); e2e: click node moves cursor to expected offset.
Out of scope: YAML/TOML. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-syntax-highlighting, m0-workbench-layout
Narrowest verification: npm run test -- --run outline (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T30 `m1-suggest-save-format` — Suggest save format

> **Delivered (2026-12-14)** for files without an extension or with a language chosen by hand (D19): the bar after Ctrl+S with Rename on disk (`rename_file`), Keep and Never (`save-format.json`, Undo, two commands), Save As pre-filled, setting `files.suggestSaveFormat`. Untitled documents: T72.

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: SF-01. Expected plan size: 3 steps. Branch: `feat/m1-suggest-save-format`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-suggest-save-format
Intent: On save of an untitled or mismatched-extension buffer, pre-fill and suggest the detected language's preferred extension with Accept / Keep / Never; never rename automatically.
Task class: small_change
Context: KB §j; SF-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-suggest-save-format/.
Constraints: Only for confident detection (user override, shebang, strong sniff). Setting files.suggestSaveFormat. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-suggest-save-format, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest decision table (detected × current extension × confidence); e2e: untitled JSON → dialog pre-filled `.json`.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-language-registry, m1-explorer-create
Narrowest verification: npm run test -- --run suggest-save (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T31 `m1-epoch-converter` — Epoch converter

> **Delivered (2026-12-21)**: the Epoch tab of the bottom panel, with the command Epoch: Open Converter; the zone and the fields last for the session. It was also the first task reviewed with the independent review of method 2.1.0.

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: EP-01. Expected plan size: 4 steps. Branch: `feat/m1-epoch-converter`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-epoch-converter
Intent: Bottom-panel 'Epoch' tool: s/ms/µs/ns ↔ human date with unit auto-detect, IANA time zone selector, live 'now', copy buttons; reverse conversion from date+zone.
Task class: substantial
Context: KB §l; EP-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-epoch-converter/.
Constraints: BigInt nanosecond arithmetic; no Temporal dependency; feature-detect Intl.supportedValuesOf. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-epoch-converter, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest table tests incl. negative epochs, 19-digit ns, DST transitions in Europe/Rome and America/New_York.
Out of scope: Convert selection (m2-epoch-selection). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-i18n-foundation, m0-workbench-layout
Narrowest verification: npm run test -- --run epoch (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T32 `m1-autocomplete-basic` — Syntax-aware autocomplete (keywords, buffer, tree symbols)

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: AC-01. Expected plan size: 4 steps. Branch: `feat/m1-autocomplete-basic`.

> **Delivered (2026-12-30)**: suggestions while typing and on request. The keyword lists are one per highlighter, generated from the installed packages, not one per language id.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-autocomplete-basic
Intent: Completion sources selected by active language: keyword lists, buffer words, syntax-tree symbols (JSON keys, XML tags/attributes, CSS properties), and the words learned from the user's corrected files (`learning.suggest(language, prefix, previous)` of m1-language-registry: words by prefix, those usually following the previous word first).
Task class: substantial
Context: KB §h decision 1; AC-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-autocomplete-basic/.
Constraints: Keyword lists as JSON per language id; disabled in large-file mode; setting to turn off; the learned source has its own setting `editor.learnedSuggestions` (boolean, default true; off when `languages.learning` is off) (owner: auto fill must be switchable in settings). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-autocomplete-basic, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest per source; e2e: typing in Python file suggests `def`.
Out of scope: Snippets, LSP. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-language-picker, m1-language-registry
Narrowest verification: npm run test -- --run autocomplete (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T33 `m1-layout-persistence` — Layout persistence

Risk: **HIGH-risk candidate — file-system writes**. Features: UI-02, ED-12 (last project). Expected plan size: 2 steps. Branch: `feat/m1-layout-persistence`.

> **Widened by the owner (2026-12-31)**: the last project opens again at start (taken from T45), with Open Folder… and Close Folder and Open Another… and their keys. Six steps.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-layout-persistence
Intent: Persist sidebar/panel visibility and sizes per workspace in the data dir.
Task class: small_change
Context: UI-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-layout-persistence/.
Constraints: Stored in data/state/<workspace-hash>.json. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-layout-persistence, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest; e2e restart keeps sizes.
Out of scope: Open tabs (m2-session-restore). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-explorer-multiroot
Narrowest verification: npm run test -- --run layout-persist (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes
```

#### T73 `m1-remember-session` — The app as it was left

Risk: **HIGH-risk candidate — file-system writes**. Features: UI-02. Expected plan size: 6 steps. Branch: `feat/m1-remember-session`. Added on 2026-12-31, asked by the owner in the check of T33; before T34.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-remember-session
Intent: The window comes back with its size and place, the terminal tabs with name and folder, the epoch converter with its values; new icons for Refresh and Collapse All; the shortcuts in the empty explorer.
Task class: substantial
Context: UI-02; m1-layout-persistence, m1-terminal-panel, m1-epoch-converter, m1-explorer-multiroot. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-remember-session/.
Constraints: data/window.json written and read by Rust alone; data/session.json with known sections; a window is never restored where it cannot be reached; a restored terminal starts its shell when it is shown. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-remember-session, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust and Vitest tests, a restart in the mounted workbench; owner's check.
Out of scope: Text and programs of the terminals; open tabs (m2-session-restore). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-layout-persistence
Narrowest verification: npm run verify
HIGH-risk triggers: file-system writes; IPC contract change
```

#### T34 `m1-text-conversions` — Text conversions: framework, Base64, URL

Risk: **HIGH-risk candidate — file-system writes; IPC contract change**. Features: TX-01, TX-02, TX-03. Expected plan size: 5 steps. Branch: `feat/m1-text-conversions`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-text-conversions
Intent: "Convert" commands (palette and editor context menu) that transform the selection, or the whole document, as one undoable edit or into a new tab: Base64 encode/decode (standard/base64url, padding on/off, strict/loose) and URL percent-encode/decode.
Task class: substantial
Context: KB §n; TX-01, TX-02, TX-03. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-text-conversions/.
Constraints: Pure TypeScript codec module, no new dependency; text ↔ bytes always via UTF-8 (never btoa/atob on text); Uint8Array.fromBase64/toBase64 only behind feature detection; errors never change the text; non-UTF-8 decode results shown as hex, "Save bytes as file…" first shows a warning popup about the risk (bytes written as decoded, unchecked; possible overwrite) with Cancel as the default button, then reuses the existing save command and dialog, and the save is logged; command labels in EN and IT catalogs. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-text-conversions, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest with the RFC 4648 §10 test vectors, non-ASCII round-trips, strict-mode rejections, lone-surrogate URL input; e2e: encode/decode a selection and undo it in one step.
Out of scope: Hex, case, escapes, quoted-printable, hashes, Base32 (m2-text-conversions-extra). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-i18n-foundation, m1-command-palette, m1-tabs-documents
Narrowest verification: npm run test -- --run convert (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes (save decoded bytes as a file)
```

#### T64 `m1-file-icons` — File and folder icons and colors

> **Delivered (2026-12-17)**, with the owner's additions: in the explorer the icon and the name take their color from the syntax palette, else from the theme (`explorer.colorNames` turns the names off). The icons are drawn for Semola Code: no dependency and no third-party asset.

Risk: **HIGH-risk candidate — new dependency or bundled third-party assets (icon set)**. Features: FX-06. Expected plan size: 4 steps. Branch: `feat/m1-file-icons`. Added on 2026-12-12 by evolution EV-003 (owner request).

```text
TASK REQUEST — paste into Promptizer
Slug: m1-file-icons
Intent: Explorer rows and tabs show an icon per file type and per folder kind, colored by the active theme: the language registry decides the file's icon (language, then special file names such as Dockerfile, package.json), a small table the folder's (src, test, docs, .git, node_modules…, open and closed).
Task class: substantial
Context: KB §p (icon sets and licenses); FX-06; m1-language-registry, m1-themes. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-file-icons/.
Constraints: Icons drawn for Semola Code or from a permissively licensed set (MIT preferred; CC BY-SA only with the owner's approval; brand logos per their owners' terms), recorded in docs/DEPENDENCIES.md. Colors are theme tokens with a contrast check. Icons are SVG sprites or a font loaded once; no per-row network or file access. Large folders stay smooth (virtualized list). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-file-icons, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: icon chosen for a table of names and languages; screenshot of the explorer in light and dark.
Out of scope: Git decorations (m2-git-status), icon themes chosen by the user. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-themes, m1-explorer-create
Narrowest verification: npm run test -- --run file-icons (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependency or bundled third-party assets
```


#### T70 `m1-title-bar` — Title bar drawn by the app

Risk: MEDIUM (window decorations, the main window created by Rust, four window-control permissions). Features: UI-03. Plan: 8 steps (revision 3). Branch: `feat/m1-title-bar`. Added on 2026-12-12 at the owner's request (D17), delivered by its own plan: `WORKFLOW_HANDOFFS/m1-title-bar/`.

```text
TASK REQUEST — recorded after the fact (the owner asked directly)
Slug: m1-title-bar
Intent: A title bar drawn by the app in the colors of the selected color theme on Linux and Windows (no system bar, no Wayland icon), with drag, double-click to maximize, minimize/maximize/close buttons and native buttons on macOS; a window.titleBarStyle setting, read at start, to use the system bar; the Settings drop-down and checkboxes drawn in the theme's colors.
Task class: substantial
Context: D17; UI-03; m1-themes. Audit trail: WORKFLOW_HANDOFFS/m1-title-bar/.
Constraints: The bar follows the selected theme (family and light/dark). Only the window-control permissions it needs, main window only. Closing asks about unsaved changes as before. Every bundled theme passes 4.5:1 for the title colors. Plan approved by the owner (r2), one Conventional Commit per step on branch feat/m1-title-bar, no-reply identity only.
Expected evidence: Vitest: title bar, configuration and capability, title colors, drop-down; the owner's check on KDE Wayland.
Out of scope: The in-app syntax palette editor (EV-004, TH-04); the taskbar icon of the portable app; menus or the file name in the title bar. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-themes
Narrowest verification: npm run verify
HIGH-risk triggers: none
```

#### T71 `m1-syntax-palettes` — Syntax color palettes made in the app

Risk: **HIGH-risk candidate — file-system writes (palette files, export)**. Features: TH-04. Expected plan size: 6 steps. Branch: `feat/m1-syntax-palettes`. Added on 2026-12-13 by evolution EV-004 (owner request, D18).

```text
TASK REQUEST — paste into Promptizer
Slug: m1-syntax-palettes
Intent: An editor in the app for named syntax color palettes: about 30 categories that the parsers tell apart (member-access operator, variable, class, function defined and called, operator, primitive type…), a color for light and for dark, general colors plus exceptions for one language, a live preview with a contrast warning; a palette is used over any color theme ("Theme colors" stays the default) or saved as the adjustments of one theme family; export a palette to a JSON file and import one, also the syntax colors of a VS Code color theme file.
Task class: substantial
Context: KB §q (VS Code customizations, TextMate scopes, Lezer tags and modifiers); TH-04; D18; m1-themes (theme engine, SYNTAX_SCOPES), m1-syntax-highlighting (HighlightStyle in syntax.ts), m1-title-bar (themed Dropdown). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-syntax-palettes/.
Constraints: Categories only where a Lezer tag or modifier tells them apart, each falling back to a broader one and finally to the theme's color. A language exception never changes another language. Palettes and their choice live in the data directory and the settings; writes are atomic and inside the data directory, except the export, which goes to a file the user picks. Imported files are validated (size cap, JSON, colors), never executed. Contrast below 4.5:1 is warned about, not blocked. IT and EN strings. No palette content in the logs beyond names and counts. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-syntax-palettes, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: category fallback, per-language exception, palette over a theme and as a theme's adjustments, export and import round trip, VS Code tokenColors import; Rust tests for the palette files; the owner's check in the app.
Out of scope: Font styles (bold, italic); whole-theme import (m2-theme-import); semantic highlighting from language servers. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-themes, m1-title-bar, m1-settings-ui
Narrowest verification: npm run verify
HIGH-risk triggers: file-system writes
```

#### T72 `m1-untitled-files` — Untitled documents (New Untitled File)

> **Delivered (2026-12-15)**, with the owner's additions: a + after the tabs and New File in Welcome; a detected language stays while the text is incomplete; the first save takes also what was typed while the dialog was open. It also delivers T54.

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: SF-01 (untitled part). Expected plan size: 5 steps. Branch: `feat/m1-untitled-files`. Added on 2026-12-14 (D19, owner's decision while planning T30).

```text
TASK REQUEST — paste into Promptizer
Slug: m1-untitled-files
Intent: New Untitled File (Ctrl+N, Cmd+N on macOS) opens a tab without a file ("Untitled-1"); its language is detected from the text as it is typed (or chosen with Change Language Mode); Ctrl+S opens Save As pre-filled with the save-format suggestion (Untitled-1.json for JSON); closing it with text asks Save / Don't Save / Cancel; the app's close question includes it.
Task class: substantial
Context: KB §j; SF-01; m1-suggest-save-format (the suggestion, suggestName), m1-language-registry (detection), m1-editor-core (documents store). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-untitled-files/.
Constraints: Documents without a path in the documents store (no file watching, no reload, no rename until saved); untitled text is never written anywhere until the user saves (no hot exit). IT and EN strings. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-untitled-files, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: the documents store with untitled documents (save, close, detection from text); e2e: Ctrl+N, paste JSON, Ctrl+S, the dialog pre-filled with .json.
Out of scope: restoring untitled tabs after a restart (hot exit). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-suggest-save-format
Narrowest verification: npm run verify
HIGH-risk triggers: none expected
```

#### T74 `m1-page-limits` — Limits for hostile code in the page

Risk: **HIGH-risk candidate — security limits; CI configuration**. Features: — (enabling task). Expected plan size: 6 steps. Branch: `feat/m1-page-limits`. Added on 2027-01-01, asked by the owner on 2026-12-31, before the MVP.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-page-limits
Intent: The page cannot leave the app, turn text into code or use permissions it does not need; an open workspace file cannot add folders the user did not choose; the documents say what is left.
Task class: substantial
Context: m1-layout-persistence, m1-terminal-panel, m0-tauri-scaffold. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-page-limits/.
Constraints: No new dependency; no change of the IPC contract; test code only in debug builds. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-page-limits, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust and Vitest tests; a script that tries each limit on the real app, on the three systems; owner's check.
Out of scope: The terminal in a page of its own (a study for after the MVP). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-layout-persistence, m1-terminal-panel
Narrowest verification: npm run verify && python3 scripts/e2e/page_limits.py -- src-tauri/target/debug/semola-code
HIGH-risk triggers: security; CI configuration
```

#### T35 `m1-mvp-release` — MVP hardening and v0.1.0 draft release

Risk: **HIGH-risk candidate — release step**. Features: — (enabling task). Expected plan size: 4 steps. Branch: `chore/m1-mvp-release`.

```text
TASK REQUEST — paste into Promptizer
Slug: m1-mvp-release
Intent: Run the full regression suite and perf gates on all OS, fix-list triage, update CHANGELOG, tag v0.1.0 and produce draft release artifacts.
Task class: substantial
Context: Milestone M1 demo script and acceptance criteria in docs/ROADMAP.md. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-mvp-release/.
Constraints: Defects found here go through change-assurance on the owning task; this task only records, tags and drafts. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m1-mvp-release, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Regression output on 3 OS; perf table; demo checklist ticked by the owner; draft release URL.
Out of scope: New features. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-settings-ui, m1-title-bar, m1-syntax-palettes, m1-editing-essentials, m1-large-file-mode, m1-file-watching, m1-terminal-panel, m1-outline-json-xml, m1-suggest-save-format, m1-epoch-converter, m1-autocomplete-basic, m1-layout-persistence, m1-remember-session, m1-text-conversions, m1-page-limits, m1-log-access, m1-file-icons
Narrowest verification: npm run verify && npm run test:e2e && npm run perf:check (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: release step
```

### M2 — Full

**Goal.** Formatter + user-defined rules (engine and UI), JSON/XML/text comparator, split view, session restore, search, snippets, theme import, terminal profiles, more text conversions.

**Demo script.**

1. Format a messy JSON, XML and TypeScript file; create a regexReplace rule in the rules UI, preview, apply on save.
2. Compare two JSON files whose keys are reordered: zero semantic changes; change a value: one change with JSON Patch export.
3. Compare two XML files with different attribute order: zero changes; text diff inline and side-by-side.
4. Split view, kill the app with a dirty buffer, relaunch: session and buffer restored.
5. Search in files with regex; quick-open a file; second terminal with a custom profile; import a VS Code theme.
6. Convert a selection to hex and back, to snake_case and to a JSON-escaped string; copy its SHA-256 to the clipboard.
7. Edit a file in a git repository: its explorer row and tab show M, the status bar the branch; open a "Claude Code" terminal.

**Acceptance criteria.**

- All M2 tasks PASS; regression suite green on 3 OS; perf budgets met.
- Every Must feature (FEATURES.md) is covered and demonstrated.
- Draft release v1.0.0 exists.

#### T36 `m2-formatter-core` — Formatter framework + JSON/XML formatters

Risk: **HIGH-risk candidate — new dependencies (jsonc-parser)**. Features: FM-01. Expected plan size: 5 steps. Branch: `feat/m2-formatter-core`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-formatter-core
Intent: Formatter registry per language, 'Format Document/Selection' commands, format-on-save setting; JSON via jsonc-parser format(); XML via in-house tree-based pretty-printer.
Task class: substantial
Context: KB §i decision 1; FM-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-formatter-core/.
Constraints: Formatters are pure functions text→edits; idempotence test for each. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-formatter-core, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: fixtures and idempotence for JSON/XML; e2e format command.
Out of scope: Prettier, rules. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test -- --run format-core (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (jsonc-parser)
```

#### T37 `m2-formatter-prettier` — Prettier standalone formatters

Risk: **HIGH-risk candidate — new dependencies (prettier)**. Features: FM-01. Expected plan size: 3 steps. Branch: `feat/m2-formatter-prettier`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-formatter-prettier
Intent: Lazy-load Prettier standalone + plugins for JS/TS/CSS/HTML/Markdown/YAML/GraphQL and register them.
Task class: substantial
Context: KB §i (S47, S48). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-formatter-prettier/.
Constraints: Loaded only on first format of such a language; bundle split verified; options mapped from settings/EditorConfig later. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-formatter-prettier, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest per language fixture; startup perf unchanged (gate).
Out of scope: Prettier config file discovery. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-formatter-core
Narrowest verification: npm run test -- --run format-prettier (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (prettier)
```

#### T38 `m2-formatting-rules-engine` — User-defined formatting rules engine

Risk: **HIGH-risk candidate — file-system writes**. Features: FM-02. Expected plan size: 5 steps. Branch: `feat/m2-formatting-rules-engine`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-formatting-rules-engine
Intent: Declarative data/formatting-rules.json (JSON Schema) with rule types trimTrailingWhitespace, insertFinalNewline, indent, regexReplace, maxBlankLines, sortJsonKeys, caseTransform; applied after the language formatter in order, on format and/or save.
Task class: substantial
Context: KB §i decision 3; FM-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-formatting-rules-engine/.
Constraints: regexReplace runs in a Worker with a time limit; invalid rules are reported, never crash. Schema versioned (`version: 1`). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-formatting-rules-engine, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest per rule type + ordering + schema validation errors + regex timeout.
Out of scope: UI. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-formatter-core
Narrowest verification: npm run test -- --run rules-engine (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes
```

#### T39 `m2-formatting-rules-ui` — Formatting rules editor UI

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: FM-03. Expected plan size: 4 steps. Branch: `feat/m2-formatting-rules-ui`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-formatting-rules-ui
Intent: Form UI to list/add/edit/reorder/enable rules with live preview on the active buffer; 'Open as JSON'.
Task class: substantial
Context: FM-03. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-formatting-rules-ui/.
Constraints: UI writes the same file via the engine API; round-trip preserves unknown fields. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-formatting-rules-ui, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest component tests; e2e: create regexReplace rule, preview, save, format applies it.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-formatting-rules-engine
Narrowest verification: npm run test:e2e -- --spec rules-ui (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T40 `m2-editorconfig` — EditorConfig support

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: FM-04. Expected plan size: 3 steps. Branch: `feat/m2-editorconfig`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-editorconfig
Intent: Read .editorconfig files (closest wins) and apply indent, EOL, charset, trim, final newline as implicit low-priority rules and editor settings.
Task class: substantial
Context: KB §i (S49); FM-04. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-editorconfig/.
Constraints: Parser follows the spec globs; tests from the spec examples. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-editorconfig, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest glob and precedence tests.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-formatting-rules-engine
Narrowest verification: npm run test -- --run editorconfig (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T41 `m2-diff-text` — Text comparator

Risk: **HIGH-risk candidate — new dependencies (@codemirror/merge)**. Features: DF-01. Expected plan size: 4 steps. Branch: `feat/m2-diff-text`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-diff-text
Intent: Compare view using @codemirror/merge: side-by-side and inline, sources = two tabs, tab vs file, clipboard; ignore whitespace/EOL toggles.
Task class: substantial
Context: KB §m decision 1; DF-01. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-diff-text/.
Constraints: Opens as a special tab; read-only sides unless explicitly enabled. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-diff-text, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest for source selection; e2e: compare two fixtures, chunk count matches.
Out of scope: Semantic modes. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test:e2e -- --spec diff-text (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (@codemirror/merge)
```

#### T42 `m2-diff-json-semantic` — Semantic JSON diff

Risk: **HIGH-risk candidate — new dependencies (jsondiffpatch)**. Features: DF-02. Expected plan size: 4 steps. Branch: `feat/m2-diff-json-semantic`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-diff-json-semantic
Intent: JSON mode: canonicalise (sorted keys per JCS, normalised numbers, whitespace-insensitive) then diff; structural change list (jsondiffpatch) with paths; export RFC 6902.
Task class: substantial
Context: KB §m decision 2 (S60, S62). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-diff-json-semantic/.
Constraints: Option 'array order matters' default on. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-diff-json-semantic, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: key-reordered documents → zero changes; known changes → expected JSON Patch.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-diff-text, m2-formatter-core
Narrowest verification: npm run test -- --run diff-json (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (jsondiffpatch)
```

#### T43 `m2-diff-xml-semantic` — Semantic XML diff

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: DF-03. Expected plan size: 4 steps. Branch: `feat/m2-diff-xml-semantic`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-diff-xml-semantic
Intent: XML mode: canonical attribute order (C14N-like), optional whitespace-only text collapse and trim, optional sibling sort; pretty-print then diff.
Task class: substantial
Context: KB §m decision 3 (S63). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-diff-xml-semantic/.
Constraints: Default options documented; namespaces preserved. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-diff-xml-semantic, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest: attribute-reordered/whitespace-different XML → zero changes; real change detected.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-diff-text, m2-formatter-core
Narrowest verification: npm run test -- --run diff-xml (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T44 `m2-split-view` — Split editor groups

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-07. Expected plan size: 4 steps. Branch: `feat/m2-split-view`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-split-view
Intent: Two editor groups side by side, move/copy tab between groups, focus commands.
Task class: substantial
Context: ED-07. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-split-view/.
Constraints: Same document in two groups shares one state (two views). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-split-view, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest; e2e split and edit in both views.
Out of scope: More than two groups. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test -- --run split (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T45 `m2-session-restore` — Session restore, hot exit and auto save

Risk: **HIGH-risk candidate — file-system writes**. Features: ED-12, ED-19. Expected plan size: 5 steps. Branch: `feat/m2-session-restore`.

> **Already delivered by T33 (2026-12-31)**: the last project opens again at start (`recent.json`); by T73: size and place of the window, terminal tabs. Tabs and cursors get their own section in `state/<hash>.json`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-session-restore
Intent: Persist tabs, cursors (the open workspace: done in T33); back up unsaved buffers to data/backups on exit and restore them; auto save modes.
Task class: substantial
Context: KB §a (S64); ED-12, ED-19. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-session-restore/.
Constraints: Backups written atomically; restored only after integrity check; removed after save. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-session-restore, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: e2e: kill app with dirty buffer, relaunch, content restored.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-split-view
Narrowest verification: npm run test:e2e -- --spec session (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes
```

#### T46 `m2-search-in-files` — Find in files

Risk: **HIGH-risk candidate — file-system writes (replace in files); new dependencies (regex, ignore crates)**. Features: ED-05. Expected plan size: 5 steps. Branch: `feat/m2-search-in-files`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-search-in-files
Intent: Workspace search (Rust, streaming results) with regex, case, whole word, include/exclude globs; results tree; replace in files with preview.
Task class: substantial
Context: ED-05. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-search-in-files/.
Constraints: Respects ignore globs; cancellable; binary files skipped. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-search-in-files, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests on fixture tree; e2e search and open result.
Out of scope: Index. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml search (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes (replace in files); new dependencies (regex, ignore crates)
```

#### T47 `m2-quick-open` — Quick open and go to line

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-18. Expected plan size: 3 steps. Branch: `feat/m2-quick-open`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-quick-open
Intent: Ctrl/Cmd+P fuzzy file open across roots; Ctrl+G go to line[:col].
Task class: small_change
Context: ED-18. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-quick-open/.
Constraints: File list cached and invalidated by watcher events. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-quick-open, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest fuzzy ranking; e2e.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-search-in-files
Narrowest verification: npm run test -- --run quick-open (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T48 `m2-explorer-file-ops` — Rename, delete to trash, move

Risk: **HIGH-risk candidate — file-system writes (destructive: delete/move); new dependencies (trash crate)**. Features: FX-03. Expected plan size: 5 steps. Branch: `feat/m2-explorer-file-ops`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-explorer-file-ops
Intent: Explorer rename, delete to OS trash, drag-move, copy path, reveal in OS file manager; open tabs follow renames.
Task class: substantial
Context: FX-03. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-explorer-file-ops/.
Constraints: Delete always to trash; confirmation dialog; scope-enforced. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-explorer-file-ops, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests; e2e rename keeps tab open.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml file_ops (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes (destructive: delete/move); new dependencies (trash crate)
```

#### T49 `m2-keybinding-overrides` — User keybinding overrides

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: ED-10. Expected plan size: 3 steps. Branch: `feat/m2-keybinding-overrides`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-keybinding-overrides
Intent: data/keybindings.json overrides with conflict detection and a simple keybinding list UI.
Task class: substantial
Context: ED-10. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-keybinding-overrides/.
Constraints: Same JSON shape as default keymap. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-keybinding-overrides, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest override/conflict tests.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test -- --run keybindings (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T50 `m2-terminal-profiles` — Terminal tabs and shell profiles

> **Partly delivered by `m1-terminal-panel` CR-001 (2026-12-16, owner's request):** several terminals in tabs, with the folder choice, names and keys. The owner does not want terminals side by side. What remains here: the shell profiles (path, args, env, default per system) and the Claude Code profile.

Risk: **HIGH-risk candidate — terminal/PTY and process spawning**. Features: TM-02, AI-02. Expected plan size: 4 steps. Branch: `feat/m2-terminal-profiles`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-terminal-profiles
Intent: Multiple terminals in the panel; profiles (path, args, env) per OS in settings; default profile selection.
Task class: substantial
Context: KB §e (S41); TM-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-terminal-profiles/.
Constraints: Profiles validated: executable must exist. A ready "Claude Code" profile (command `claude`) is offered when that command is found on the PATH (AI-02, EV-003). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-terminal-profiles, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust + e2e: two terminals with different profiles.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test:e2e -- --spec terminal-profiles (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: terminal/PTY and process spawning
```

#### T51 `m2-snippets` — Snippets

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: AC-02. Expected plan size: 4 steps. Branch: `feat/m2-snippets`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-snippets
Intent: Built-in and user snippets (data/snippets/<languageId>.json, VS Code-style) as completion source with tab stops.
Task class: substantial
Context: KB §h decision 2; AC-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-snippets/.
Constraints: Body syntax subset documented; invalid snippets reported. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-snippets, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest parse/convert tests; e2e expand snippet.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test -- --run snippets (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T52 `m2-theme-import` — VS Code theme import

Risk: **HIGH-risk candidate — file-system writes**. Features: TH-03. Expected plan size: 3 steps. Branch: `feat/m2-theme-import`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-theme-import
Intent: Import a whole *-color-theme.json (workbench colors + tokenColors subset) into data/themes as a user theme, with a mapping report. Importing only a theme's syntax colors is done by m1-syntax-palettes (EV-004).
Task class: substantial
Context: KB §k decision 1; TH-03. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-theme-import/.
Constraints: Unknown keys ignored and listed in the report. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-theme-import, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest with two sample theme files authored for the test.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test -- --run theme-import (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: file-system writes
```

#### T53 `m2-outline-yaml-toml` — YAML (and TOML if cheap) outline

> **Delivered by T29 `m1-outline-json-xml` (2026-12-14).** The owner widened T29 to every markup and JSON-like family: YAML from the editor's syntax tree and TOML by a line reader, without the `yaml` dependency. This request is kept for the record; it is not to be started.

Risk: **HIGH-risk candidate — new dependencies (yaml)**. Features: OL-03. Expected plan size: 4 steps. Branch: `feat/m2-outline-yaml-toml`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-outline-yaml-toml
Intent: Outline for YAML via the YAML language tree or `yaml` library ranges; TOML only if a tree parser exists without new heavy deps (decision recorded).
Task class: substantial
Context: KB §g decision 5; OL-03. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-outline-yaml-toml/.
Constraints: Reuse OL tree model. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-outline-yaml-toml, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest fixtures; decision note for TOML.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test -- --run outline-yaml (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (yaml)
```

#### T54 `m2-untitled-detection` — Content-based detection for untitled buffers

> **Delivered by T72 `m1-untitled-files` (2026-12-15).** The owner approved detection while typing there, with the steps of m1-language-registry (`#!`, JSON, XML, HTML, YAML). This task is closed; nothing is left to do here.

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: SX-04. Expected plan size: 3 steps. Branch: `feat/m2-untitled-detection`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-untitled-detection
Intent: Re-run content sniffing while typing in untitled buffers (debounced) and switch language when confident.
Task class: small_change
Context: KB §d decision 2.6; SX-04. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-untitled-detection/.
Constraints: Never overrides a user selection. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-untitled-detection, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest sniff table.
Out of scope: ML model. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test -- --run sniff (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T55 `m2-epoch-selection` — Convert selection as epoch

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: EP-02. Expected plan size: 2 steps. Branch: `feat/m2-epoch-selection`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-epoch-selection
Intent: Command and context-menu action converting the selected number with the epoch engine; hover shows conversion.
Task class: small_change
Context: EP-02. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-epoch-selection/.
Constraints: Reuse engine from m1-epoch-converter. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-epoch-selection, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest; e2e.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test -- --run epoch-selection (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T56 `m2-single-instance` — Single instance and open-with

Risk: **HIGH-risk candidate — new dependencies (tauri-plugin-single-instance)**. Features: PL-04. Expected plan size: 3 steps. Branch: `feat/m2-single-instance`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-single-instance
Intent: Second launch forwards paths to the running instance; CLI `semola <path…>` opens files/folders.
Task class: substantial
Context: PL-04; Tauri single-instance plugin (S42). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-single-instance/.
Constraints: Portable: no OS file-association registration in this task. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-single-instance, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: e2e/manual: second launch opens file in first window on each OS.
Out of scope: File associations. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test:e2e -- --spec single-instance (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (tauri-plugin-single-instance)
```

#### T57 `m2-text-conversions-extra` — More text conversions

Risk: **HIGH-risk candidate — new dependencies (only if TX-08 uses Rust hash crates)**. Features: TX-04, TX-05, TX-06, TX-07, TX-08, TX-09. Expected plan size: 6 steps. Branch: `feat/m2-text-conversions-extra`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-text-conversions-extra
Intent: Add to the m1-text-conversions framework: hex ↔ text, case conversion (Notepad++ set plus camelCase/snake_case/kebab-case), JSON/HTML/Unicode escape and unescape, quoted-printable, hashes of the selection (MD5, SHA-1, SHA-256, SHA-512) copied to the clipboard, Base32.
Task class: substantial
Context: KB §n; TX-04, TX-05, TX-06, TX-07, TX-08, TX-09. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-text-conversions-extra/.
Constraints: Reuse the m1 codec module and command surface; hashing spawns no process; any hash crate goes through the dependency review (STACK_DECISION R10). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-text-conversions-extra, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest per converter with published test vectors (RFC 4648 Base32/Base16, known hash digests); e2e: one conversion per group.
Out of scope: SAML decoding (Won't). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release
Narrowest verification: npm run test -- --run convert (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (only if TX-08 uses Rust hash crates)
```

#### T63 `m2-autocorrect` — Language-aware auto-correction

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: AC-04. Expected plan size: 4 steps. Branch: `feat/m2-autocorrect`. Added on 2026-12-12 at the owner's request during m1-language-registry, which prepared `learning.nearest`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-autocorrect
Intent: Fewer mistakes while typing: a word that is not known in the document's language (detected, or chosen by the user) is corrected to, or offered as, the nearest known word: keywords of the language and the words learned from the user's corrected files (`learning.nearest(language, word)` of m1-language-registry, at most 2 edits: a wrong, missing or extra letter, or two letters swapped).
Task class: substantial
Context: AC-04; src/lib/languages/learning.ts (m1-language-registry, THINK decision 9). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-autocorrect/.
Constraints: Setting `editor.autoCorrect` (default to be decided in the plan; off when `languages.learning` is off for the learned words) (owner: auto-correction must be switchable in settings). When to correct (on word end, as a suggestion only, never in strings or comments) and how to undo a correction are decided in the plan. Never in large-file mode. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-autocorrect, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest table of typos per language; e2e: a typo is corrected and undone.
Out of scope: spelling of prose, grammar. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-autocomplete-basic, m1-language-picker
Narrowest verification: npm run test -- --run autocorrect (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T65 `m2-git-status` — Git status in the explorer, tabs and status bar

Risk: **HIGH-risk candidate — new dependencies (a git library)**. Features: SC-01. Expected plan size: 5 steps. Branch: `feat/m2-git-status`. Added on 2026-12-12 by evolution EV-003 (owner request).

```text
TASK REQUEST — paste into Promptizer
Slug: m2-git-status
Intent: For files in a local git repository: modified, added, untracked, deleted, ignored and conflict states as a letter at the right of explorer rows, on folders that contain changes and on tabs (the color of the name belongs to m1-file-icons; only the letter may be colored); the current branch in the status bar; refreshed by file watching.
Task class: substantial
Context: KB §p (gix, git2, the git executable); SC-01; m1-file-watching, m1-file-icons. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-git-status/.
Constraints: Read-only: no commit, stage, checkout or push. Library chosen in the plan: gix preferred (pure Rust, Apache-2.0/MIT), git2 or the git executable as fallback if gix status misses a needed case. Status computed in the backend off the UI thread, debounced; repositories found per workspace root; ignored folders not scanned. Colors are theme tokens. Log events without file content. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m2-git-status, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests on a temporary repository (each state); Vitest for the decorations; e2e: edit a file, see M.
Out of scope: History and accounts (M4), staging and committing. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-mvp-release, m1-file-icons
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml git_status && npm run test -- --run git-status (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (a git library)
```

#### T58 `m2-full-release` — v1.0.0 draft release

Risk: **HIGH-risk candidate — release step**. Features: — (enabling task). Expected plan size: 4 steps. Branch: `chore/m2-full-release`.

```text
TASK REQUEST — paste into Promptizer
Slug: m2-full-release
Intent: Full regression and perf on 3 OS, CHANGELOG, tag v1.0.0, draft release artifacts.
Task class: substantial
Context: Milestone M2 demo script. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m2-full-release/.
Constraints: As m1-mvp-release. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m2-full-release, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Regression and perf output; owner demo checklist; draft release URL.
Out of scope: New features. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-formatter-prettier, m2-formatting-rules-ui, m2-editorconfig, m2-diff-json-semantic, m2-diff-xml-semantic, m2-session-restore, m2-quick-open, m2-explorer-file-ops, m2-keybinding-overrides, m2-terminal-profiles, m2-snippets, m2-theme-import, m2-outline-yaml-toml, m2-untitled-detection, m2-epoch-selection, m2-single-instance, m2-text-conversions-extra, m2-git-status
Narrowest verification: npm run verify && npm run test:e2e && npm run perf:check (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: release step
```

### M3 — Later

**Goal.** Optional extras: minimap, .code-workspace import, external formatter hook, LSP client.

**Demo script.**

1. Show each extra behind its setting; show perf gate still green.

**Acceptance criteria.**

- Each task PASS; no regression; HIGH-risk approvals recorded for process-spawning tasks.

#### T59 `m3-minimap` — Minimap

Risk: **HIGH-risk candidate — new dependencies (if a minimap package is used)**. Features: ED-20. Expected plan size: 3 steps. Branch: `feat/m3-minimap`.

```text
TASK REQUEST — paste into Promptizer
Slug: m3-minimap
Intent: Document overview strip (setting, off in large-file mode).
Task class: substantial
Context: ED-20. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m3-minimap/.
Constraints: Must not breach perf budgets. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m3-minimap, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest; perf gate.
Out of scope: anything not named in Intent. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-full-release
Narrowest verification: npm run test -- --run minimap (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (if a minimap package is used)
```

#### T60 `m3-import-code-workspace` — Import .code-workspace

Risk: **not a HIGH-risk candidate (Planner computes LOW/MEDIUM)**. Features: FX-05. Expected plan size: 2 steps. Branch: `feat/m3-import-code-workspace`.

```text
TASK REQUEST — paste into Promptizer
Slug: m3-import-code-workspace
Intent: Read folders (and name) from VS Code workspace files.
Task class: small_change
Context: KB §f (S40); FX-05. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m3-import-code-workspace/.
Constraints: Comments allowed (jsonc-parser). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m3-import-code-workspace, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Vitest fixtures.
Out of scope: Settings/extensions sections. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-full-release
Narrowest verification: npm run test -- --run code-workspace (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: none expected
```

#### T61 `m3-external-formatter` — External formatter hook

Risk: **HIGH-risk candidate — process spawning**. Features: FM-05. Expected plan size: 4 steps. Branch: `feat/m3-external-formatter`.

```text
TASK REQUEST — paste into Promptizer
Slug: m3-external-formatter
Intent: Per-language external CLI formatter via stdin/stdout with timeout.
Task class: substantial
Context: KB §i decision 2; FM-05. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m3-external-formatter/.
Constraints: User-configured only; no shell interpolation; timeout and size limits. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m3-external-formatter, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests with a fake formatter binary.
Out of scope: Bundled formatters. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-full-release
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml external_formatter (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: process spawning
```

#### T62 `m3-lsp-client` — Optional LSP client

Risk: **HIGH-risk candidate — process spawning; new dependencies**. Features: AC-03. Expected plan size: 6 steps. Branch: `feat/m3-lsp-client`.

```text
TASK REQUEST — paste into Promptizer
Slug: m3-lsp-client
Intent: Spawn user-configured language servers and connect completion/diagnostics/hover.
Task class: substantial
Context: KB §h decision 3; AC-03. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m3-lsp-client/.
Constraints: Off by default; per-language command in settings. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m3-lsp-client, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Integration test with a minimal stub server.
Out of scope: Bundled servers. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-full-release
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml lsp && npm run test -- --run lsp (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: process spawning; new dependencies
```

### M4 — Integrations

Added on 2026-12-12 by evolution EV-003 (owner request): the editor connected to git history, to the owner's GitHub and GitLab accounts and to Claude, after v1.0.

**Goal.** Git history with a graph, GitHub/GitLab accounts and remote history, Claude chat.

**Demo script.**

1. Open the history section on a repository with merges: branches, graph, a commit's files and their diff.
2. Sign in to GitHub with the device code; list projects; browse a branch's history; clone one and open it.
3. Sign in to a GitLab instance the same way; sign out: the token is gone from the OS credential store.
4. Ask Claude about a selected function in the chat panel; insert the answer into the editor.
5. Open the logs: no token or API key appears.

**Acceptance criteria.**

- Each task PASS; no regression; HIGH-risk approvals recorded.
- Credentials only in the OS credential store (checked per OS), never in settings or logs.

#### T66 `m4-git-history` — Git history and graph view

Risk: **HIGH-risk candidate — new dependencies (graph rendering, if any)**. Features: SC-02. Expected plan size: 6 steps. Branch: `feat/m4-git-history`. Added on 2026-12-12 by evolution EV-003 (owner request).

```text
TASK REQUEST — paste into Promptizer
Slug: m4-git-history
Intent: An activity-bar section for the repository of a workspace root: branches, the commit list with a graph of branches and merges, a commit's message, author, date and changed files, each opening a diff (the comparator of M2).
Task class: substantial
Context: KB §p (revwalk in gix and git2); SC-02; m2-git-status, m2-diff-text. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m4-git-history/.
Constraints: Local repository only; history read in pages (no full load of large histories); graph lanes computed in the backend; read-only. Keyboard navigable and translated (IT/EN). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m4-git-history, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests: graph lanes for a fixture repository with merges; Vitest for the view; owner check on a real repository.
Out of scope: Remote repositories (m4-remote-history), staging, committing, rebasing. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-full-release, m2-git-status, m2-diff-text
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml git_history && npm run test -- --run git-history (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (graph rendering, if any)
```

#### T67 `m4-git-accounts` — GitHub and GitLab sign-in

Risk: **HIGH-risk candidate — credentials; network access; new dependencies (keyring, HTTP client)**. Features: SC-03. Expected plan size: 5 steps. Branch: `feat/m4-git-accounts`. Added on 2026-12-12 by evolution EV-003 (owner request).

```text
TASK REQUEST — paste into Promptizer
Slug: m4-git-accounts
Intent: Sign in to GitHub and GitLab (gitlab.com and self-hosted) from the app with the OAuth device flow, show the signed-in account, sign out.
Task class: substantial
Context: KB §p (GitHub device flow, GitLab device grant and PKCE, keyring); SC-03; §Credentials. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m4-git-accounts/.
Constraints: Device flow without a client secret in the app; GitLab self-hosted below 17.3 uses PKCE. Tokens only in the OS credential store (keyring or keyring-core with the native stores), never in settings, logs or files; signing out deletes them; the log records only the provider and the outcome. Network calls only to the provider the user chose. The OAuth applications' registration is an owner action recorded in the plan. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m4-git-accounts, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests with a stub provider (device flow, slow_down, expiry, denial); owner check against the real providers.
Out of scope: Browsing projects (m4-remote-history), pushing. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m4-git-history
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml git_accounts (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: credentials; network access; new dependencies (keyring, HTTP client)
```

#### T68 `m4-remote-history` — Projects and remote history

Risk: **HIGH-risk candidate — network access; file-system writes (clone)**. Features: SC-03. Expected plan size: 5 steps. Branch: `feat/m4-remote-history`. Added on 2026-12-12 by evolution EV-003 (owner request).

```text
TASK REQUEST — paste into Promptizer
Slug: m4-remote-history
Intent: With a signed-in account: list the user's projects, browse their branches and commit history in the history section (graph included), clone a project into a chosen folder and open it as a workspace root.
Task class: substantial
Context: KB §p (GitHub list commits, GitLab repository commits); SC-02, SC-03. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m4-remote-history/.
Constraints: Pagination of projects and commits; rate limits respected with a visible message; clone with the git library or executable into an empty folder the user picks; tokens read from the OS store only for the call. No push. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m4-remote-history, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests with recorded provider responses; owner check: browse a project's branches and clone it.
Out of scope: Pull requests, issues, pushing. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m4-git-accounts
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml remote_history && npm run test -- --run remote-history (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: network access; file-system writes (clone)
```

#### T69 `m4-claude-chat` — Claude chat panel

Risk: **HIGH-risk candidate — credentials; network access; new dependencies (HTTP client or SDK)**. Features: AI-01. Expected plan size: 5 steps. Branch: `feat/m4-claude-chat`. Added on 2026-12-12 by evolution EV-003 (owner request).

```text
TASK REQUEST — paste into Promptizer
Slug: m4-claude-chat
Intent: A panel to chat with Claude through the Messages API with streamed answers; the current selection or file can be added as context on request; answers can be copied or inserted into the editor.
Task class: substantial
Context: KB §p (Messages API, streaming); AI-01; §Credentials. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m4-claude-chat/.
Constraints: The user's API key only in the OS credential store, entered once; never in settings or logs; the conversation is logged like other content (DG-01 redaction applies), never sent anywhere but the API. Nothing is sent without an explicit user action. Model chosen in settings. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m4-claude-chat, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Rust tests with a stub API (streaming, errors, missing key); owner check with a real key.
Out of scope: Agentic editing in the editor (Claude Code runs in the terminal, AI-02). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m2-full-release
Narrowest verification: cargo test --manifest-path src-tauri/Cargo.toml claude_chat && npm run test -- --run claude-chat (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: credentials; network access; new dependencies (HTTP client or SDK)
```

## Coverage of Must features

| Must ID | Feature | Task slug(s) |
| --- | --- | --- |
| PL-01 | Portable mode | `m0-portable-data-dir`, `m0-portable-packaging` |
| PL-02 | Cross-platform builds | `m0-ci-pipeline`, `m0-portable-packaging` |
| PL-03 | Lightweight budgets | `m0-perf-baseline` |
| DG-01 | Activity log | `m0-activity-log` |
| UI-01 | Workbench layout | `m0-tauri-scaffold`, `m0-workbench-layout` |
| UI-03 | Title bar drawn by the app | `m1-title-bar` |
| ED-01 | Core text editing | `m0-editor-core` |
| ED-02 | Undo/redo | `m0-editor-core`, `m1-tabs-documents` |
| ED-03 | Multi-cursor and column selection | `m1-editing-essentials` |
| ED-04 | Find/replace with regex | `m1-editing-essentials` |
| ED-06 | Tabs | `m1-tabs-documents` |
| ED-08 | Command palette | `m1-command-palette` |
| ED-09 | Default keybindings | `m1-command-palette` |
| ED-11 | Settings | `m1-settings-layering`, `m1-settings-ui` |
| ED-13 | Encoding handling | `m1-encoding-eol` |
| ED-14 | EOL handling | `m1-encoding-eol` |
| ED-15 | i18n IT/EN | `m1-i18n-foundation` |
| ED-16 | Large-file handling | `m1-large-file-mode` |
| ED-17 | Status bar | `m1-status-bar` |
| FX-01 | Multi-root project explorer | `m1-explorer-multiroot` |
| FX-02 | Create file/folder with any extension | `m1-explorer-create` |
| FX-04 | File watching | `m1-file-watching` |
| OL-01 | JSON/XML structure outline | `m1-outline-json-xml` |
| OL-02 | Outline click-to-jump | `m1-outline-json-xml` |
| TM-01 | Integrated terminal | `m1-terminal-backend`, `m1-terminal-panel` |
| SX-01 | Syntax detection and highlighting: highlighting | `m1-syntax-highlighting` |
| SX-02 | Syntax detection and highlighting: language detection | `m1-language-registry` |
| SX-03 | Manual language selection | `m1-language-picker` |
| TH-01 | Color themes: bundled set | `m1-themes` |
| TH-04 | Syntax color palettes | `m1-syntax-palettes` |
| FM-01 | Formatter | `m2-formatter-core`, `m2-formatter-prettier` |
| FM-02 | User-defined formatting rules | `m2-formatting-rules-engine` |
| FM-03 | Formatting rules editor UI | `m2-formatting-rules-ui` |
| SF-01 | Suggest save format | `m1-suggest-save-format` |
| EP-01 | Epoch converter | `m1-epoch-converter` |
| DF-01 | JSON/XML/text comparator: text mode | `m2-diff-text` |
| DF-02 | JSON/XML/text comparator: semantic JSON diff | `m2-diff-json-semantic` |
| DF-03 | JSON/XML/text comparator: semantic XML diff | `m2-diff-xml-semantic` |
| AC-01 | Syntax-aware autocomplete | `m1-autocomplete-basic` |
| TX-01 | Text conversions framework | `m1-text-conversions` |
| TX-02 | Base64 encode/decode | `m1-text-conversions` |
| TX-03 | URL encode/decode | `m1-text-conversions` |

## HIGH-risk candidates (approval planning)

| Task | Triggers |
| --- | --- |
| `m0-tauri-scaffold` | new dependencies (Tauri, Svelte, Vite, ESLint, Vitest, Rust crates) |
| `m0-portable-data-dir` | file-system writes |
| `m0-activity-log` | new dependencies (tauri-plugin-log, log, @tauri-apps/plugin-log); file-system writes (data dir); sensitive data at rest (content capture) |
| `m0-editor-core` | new dependencies (@codemirror/*); file-system writes; tauri-plugin-dialog |
| `m0-ci-pipeline` | CI configuration (build matrix) |
| `m0-portable-packaging` | cross-platform packaging; release step |
| `m1-settings-ui` | file-system writes |
| `m1-log-access` | file-system writes (log markers) |
| `m1-encoding-eol` | new dependencies (encoding_rs, chardetng); file-system writes |
| `m1-explorer-multiroot` | file-system writes (workspace file); path-scope security |
| `m1-explorer-create` | file-system writes |
| `m1-file-watching` | new dependencies (notify, debouncer) |
| `m1-file-icons` | new dependency or bundled third-party assets (icon set) |
| `m1-syntax-palettes` | file-system writes (palette files, export) |
| `m1-syntax-highlighting` | new dependencies (@codemirror/lang-*, legacy-modes) |
| `m1-terminal-backend` | terminal/PTY and process spawning; new dependencies (portable-pty) |
| `m1-terminal-panel` | new dependencies (@xterm/*); terminal/PTY |
| `m1-layout-persistence` | file-system writes |
| `m1-remember-session` | file-system writes; IPC contract change |
| `m1-text-conversions` | file-system writes (save decoded bytes as a file); IPC contract change (optional line ending of `write_file`) |
| `m1-page-limits` | security (content policy, permissions, path scope); CI configuration |
| `m1-mvp-release` | release step |
| `m2-formatter-core` | new dependencies (jsonc-parser) |
| `m2-formatter-prettier` | new dependencies (prettier) |
| `m2-formatting-rules-engine` | file-system writes |
| `m2-diff-text` | new dependencies (@codemirror/merge) |
| `m2-diff-json-semantic` | new dependencies (jsondiffpatch) |
| `m2-session-restore` | file-system writes |
| `m2-search-in-files` | file-system writes (replace in files); new dependencies (regex, ignore crates) |
| `m2-explorer-file-ops` | file-system writes (destructive: delete/move); new dependencies (trash crate) |
| `m2-terminal-profiles` | terminal/PTY and process spawning |
| `m2-theme-import` | file-system writes |
| `m2-outline-yaml-toml` | new dependencies (yaml) |
| `m2-single-instance` | new dependencies (tauri-plugin-single-instance) |
| `m2-git-status` | new dependencies (a git library) |
| `m2-text-conversions-extra` | new dependencies (only if TX-08 uses Rust hash crates) |
| `m2-full-release` | release step |
| `m3-minimap` | new dependencies (if a minimap package is used) |
| `m3-external-formatter` | process spawning |
| `m3-lsp-client` | process spawning; new dependencies |
| `m4-git-history` | new dependencies (graph rendering, if any) |
| `m4-git-accounts` | credentials; network access; new dependencies (keyring, HTTP client) |
| `m4-remote-history` | network access; file-system writes (clone) |
| `m4-claude-chat` | credentials; network access; new dependencies (HTTP client or SDK) |

The Planner still computes the real level with `skills/approval-gate/SKILL.md`. The list above helps the owner plan approval time. With no approvers listed in project-context.md, one human acknowledges each trigger.
