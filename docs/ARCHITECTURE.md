# Architecture

This document describes how Semola Code is split into modules, which way the dependencies may go, and how modules talk to each other. The goal is that a person or a team can own a module, change it inside its own boundary, and rely on contract, integration and non-regression tests for the rest.

The rules are binding for every task (`project-context.md`). `npm run check:layers` checks them in `npm run verify`.

## ADR-0002: module architecture

- **Status:** accepted by the owner on 2026-12-11 (task `arch-module-boundaries`).
- **Previous:** ADR-0001 is the stack decision ([STACK_DECISION.md](STACK_DECISION.md)).

### Context

- Until T20 the code grew as layers for one developer. The front end had domain folders and one IPC wrapper layer. The back end was one Rust crate with 15 modules.
- Two files gathered most changes: `src/app/Workbench.svelte` (1378 lines, 51 imports) and `src-tauri/src/lib.rs` (929 lines, 22 of the 28 commands). Four shared files are touched by almost every feature: the command catalog, the keymap, the settings schema and the EN/IT locales.
- Nothing checked the module boundaries. On 2026-12-11, 7 of the 60 dependencies between modules broke the layers decided below.
- The owner wants teams to work on confined modules and to test only integration and non-regression between them.

### Decision

The owner decided four layers, with dependencies only downwards:

```text
FE  ──►  gateway  ──►  lib-BE4FE  ──►  core
```

1. **FE**: the web view (Svelte and TypeScript).
2. **Gateway**: the module that talks with the FE. It holds the Rust Tauri commands and events, and its TypeScript client is generated.
3. **lib-BE4FE**: the back-end modules that serve the FE. They never call each other.
4. **Core**: shares the session data with every module, and holds the common primitives.

The owner's three answers:
- the gateway is the Rust side of the Tauri commands, with a generated TS client;
- "i moduli BE4FE comunicano solo attraverso i core dei vari moduli": through the core's state and interfaces, never directly;
- the Session holds what is listed in [Session](#session).

### Consequences

- Every new feature is a vertical slice: an FE feature module, its commands in the gateway and its BE4FE module. Each part depends only on the layer below.
- The core and the IPC contract are shared, so changing them needs the owner's approval.
- Four refactor tasks (A1–A4 in [ROADMAP.md](ROADMAP.md#architecture-refactor), done on 2026-12-11) brought the code to these rules. The baseline of known violations is now empty, so the check refuses any violation.
- The cost is more crates, more interfaces and generated bindings. What it buys:
  - parallel work without editing the same files;
  - modules that can be tested alone;
  - one place for session state.

## Layers

```text
┌─────────────────────────────────────────────────────────────────┐
│ FE (web view)                                                   │
│   shell     src/app, App.svelte, main.ts — the host             │
│   features  lib/editor, lib/explorer, lib/workspace, …          │
│   platform  lib/ipc (client), lib/commands, lib/settings,       │
│             lib/i18n, lib/languages, log.ts, app-info.ts        │
└──────────────┬──────────────────────────────────────────────────┘
               │ only through lib/ipc (the generated client)
┌──────────────▼──────────────────────────────────────────────────┐
│ gateway (Rust)    #[tauri::command]s and events; no logic        │
└──────────────┬──────────────────────────────────────────────────┘
┌──────────────▼──────────────────────────────────────────────────┐
│ lib-BE4FE (Rust)  files · workspace · settings · dialogs · logs │
│                   one crate each; never call each other         │
└──────────────┬──────────────────────────────────────────────────┘
┌──────────────▼──────────────────────────────────────────────────┐
│ core (Rust)       Session + primitives; events to the FE        │
└─────────────────────────────────────────────────────────────────┘
```

### FE

The FE is split in three sub-layers, so FE teams also stay inside their own module:

| Sub-layer | What | May import |
| --- | --- | --- |
| **shell** | `src/app`, `src/App.svelte`, `src/main.ts`: layout, focus, and the host that mounts features and wires their contributions | features, platform, shell |
| **feature** | `src/lib/editor`, `src/lib/explorer`, `src/lib/workspace`, `src/lib/statusbar`, `src/lib/terminal` (since m1-terminal-panel), `src/lib/outline` (since m1-outline-json-xml), `src/lib/epoch` (since m1-epoch-converter), each with its views since feature-views; later search… | platform, and its own files only |
| **platform** | `src/lib/ipc` (the gateway client), `src/lib/commands` (registry, handler types), `src/lib/settings` (store), `src/lib/i18n`, `src/lib/languages` (the language registry, detection and its learning), `src/lib/ui` (shared components: the context menu, the themed drop-down, the file icons and their colors), `src/lib/log.ts`, `src/lib/ready-events.ts`, `src/lib/app-info.ts` | platform |

- A feature never imports another feature. Features cooperate through the platform: command ids, settings keys, store events, and the shell's contribution points.
- Only `src/lib/ipc` imports the Tauri back-end packages (`@tauri-apps/api/core`, `@tauri-apps/api/event`, `@tauri-apps/plugin-*`). Tests may use `@tauri-apps/api/mocks`.
- Tests (`*.test.ts`) may cross modules: integration tests mount the shell with several features.

### Gateway

- Every `#[tauri::command]` and every event sent to the FE lives in the gateway. A command:
  1. checks and converts its arguments;
  2. calls one BE4FE module;
  3. maps the result to `Result<T, IpcError>`;
  4. writes the activity-log event.
- A command holds no logic of its own.
- Since A2 the gateway is `src-tauri/src/gateway/`, one file per area (`app`, `settings`, `files`, `workspace`, `dialogs`, `logs`, `watch` since m1-file-watching, and `terminal` since m1-terminal-backend). `lib.rs` only declares the modules and starts the app. The macro `invoke_handler!` in `gateway/mod.rs` lists every command once, for the app and for the contract test.
- The gateway also sends `files-changed` (m1-file-watching): `gateway::watch` keeps one `semola_watch::Watches` in the app state, sets it from `set_watched` (paths checked against the Session's scope) and emits each debounced batch.
- The gateway streams terminal output on a Tauri `Channel` (m1-terminal-backend): `terminal_spawn` takes the channel from the front end (`onEvent`) and `gateway::terminal` sends each `TerminalEvent` (`data`, then `exit`) on it, from the session's reader thread. The program is always `semola_pty::shell::system_shell`; the front end sends only a working folder, accepted when it is a workspace folder. `terminal_ack` carries the flow-control acknowledgements. On the front end (m1-terminal-panel), `src/lib/terminal` is a feature: `TerminalSession` (no DOM) writes each `data` event to xterm and acknowledges it once written, and keeps the input and the size that come while the shell is starting until it runs, because the Windows console shows nothing before xterm has answered its question about the cursor (CR-003); `TerminalView.svelte` loads xterm and its addons with dynamic `import()`, so they are separate chunks; the shell mounts the views in the panel and keeps them mounted while hidden. Several terminals (CR-001): `terminals.ts` holds the list and the active one (no DOM), `TerminalsView.svelte` mounts one `TerminalView` per entry, `TerminalTabs.svelte` shows the tabs in the panel's header; each terminal is a separate back-end session, so the gateway did not change. The theme reaches the terminal through the `--wb-*` CSS variables, watched on the root element and, for a syntax palette, in the page's style sheets, since a feature cannot import the shell's theme controller. Colors (CR-002): `theme.ts` takes the sixteen ANSI colors from the palette and the theme by hue; `highlight.ts` says what to color in a line (no DOM), and `painter.ts` shows it with xterm's decorations, only on the visible lines of the normal screen and less often while output is running, so the buffer's text never changes. A typed command is known by its start and the prompt text before it, and is colored as a command only while that prompt is still there; what xterm answers by itself is not typing. xterm finds its decorations by their line, so `painter.ts` removes them before their markers, and all of them once a marker has died. Links go through `open_url` in the gateway, which accepts only http and https. The app passes the log clock (`TerminalState::new`) and the main window's events, so the gateway needs nothing from `lib.rs`; the main window's `Destroyed` and `RunEvent::Exit` kill every terminal.
- The outline (m1-outline-json-xml) is a feature, `src/lib/outline`, with no editor import: the shell passes it the shown editor's `EditorState`, the document's language and its large-file flag, and calls `changed()` and `cursor()` from the editor's callbacks. `OutlineController` reads the syntax tree that highlighting already parsed (`ensureSyntaxTree`, no second parser), or the text for TOML and INI, through one builder per family chosen from the registry's CodeMirror mode; `jumpTo` sets the editor's selection. The view is a side-bar view of its own: `ActivityView` has `outline`, the activity bar shows its icon (theme token `iconOutline`) and `Sidebar.svelte` renders it; the outline is built only while that view is shown.
- The epoch converter (m1-epoch-converter) is a feature, `src/lib/epoch`: `epoch.ts` holds the arithmetic (whole nanoseconds as `BigInt`; `Date` and `Intl` only for calendar fields and zone offsets, no table), `state.svelte.ts` what the tab shows for the session, `EpochView.svelte` the tab. The shell renders it as the third tab of `Panel.svelte` (`PanelTab` has `epoch`) and passes it the clipboard and the status bar message; its command `epoch.open` selects that tab.
- The text conversions (m1-text-conversions) are split in two: `src/lib/editor/convert.ts` is the codec, pure functions that return a result or a typed error and never throw; `src/app/commands/convert.ts` holds the commands. Bytes that are not text never enter a document: `writeBytes` (`src/lib/ipc/files.ts`) sends one windows-1252 character for each byte to `write_file` with `eol: null`, which writes them unchanged.
- Besides commands, the gateway owns the window events: `gateway::dialogs::on_window_event` asks `semola-dialogs` what a close does and, where the OS cannot ask (Linux without zenity), sends the event `close-requested` with the question's texts; the front end answers with `discard_and_close` or nothing.
- The TypeScript types in `src/lib/ipc/generated/` are **generated** from the Rust types by `ts-rs`:
  - `types.ts`: every type the commands exchange;
  - `commands.ts`: every command with its argument object and result type, from the table in `gateway/bindings.rs`.

  The `bindings` test fails when the files are out of date, so `npm run verify` and CI catch them. To rewrite them: `SEMOLA_BLESS_BINDINGS=1 cargo test --manifest-path src-tauri/Cargo.toml bindings`. `ts-rs` runs in test builds only (`semola-core` feature `bindings`, app dev-dependency).
- The FE calls the gateway only through `call(name, args)` in `src/lib/ipc/call.ts`, typed by `commands.ts`: a wrong command name, argument or result type is a type error. The client functions in `src/lib/ipc` wrap it. Since A4 the log client is in `src/lib/ipc/log.ts` too (`writeLog`, `writeContent`); `src/lib/log.ts` builds the events on top of it and imports nothing from Tauri.
- The **contract test** (`gateway/contract.rs`) runs the commands on Tauri's mock runtime, through the real IPC layer:
  - every command in the table is called by name with arguments shaped as the FE sends them, and its answer must parse as its result type or as an `IpcError`;
  - the five commands that open an OS dialog are called with a wrong argument and must answer with an argument error, which proves they are registered under that name.

### lib-BE4FE

- One crate per capability, in `src-tauri/crates/` (A3):

  | Crate | Folder | Capability |
  | --- | --- | --- |
  | `semola-files` | `files` | read and write, encodings, large files (`large`) |
  | `semola-workspace` | `workspace` | listing, workspace files, new files and folders (`create`, never over an existing path) and the name rules (`names`, shared with `src/lib/explorer/names.ts` through `name-cases.json`) |
  | `semola-settings` | `settings` | settings files (`ALLOWED_FILES`: `settings.json`, and `language-learning.json` since m1-language-registry); the user's themes, read-only (`list_user_themes`, since m1-themes); the syntax palettes (`list_syntax_palettes`, `write_syntax_palette`, `delete_syntax_palette`, since m1-syntax-palettes) |
  | `semola-dialogs` | `dialogs` | native dialogs (desktop portal on Linux), the save question, the close guard and its decision, which system can ask the questions (`questions`: zenity, install command) (with `tauri`, `tauri-plugin-dialog`) |
  | `semola-logs` | `log` | log access, retention (the folder is not `logs/`: `check:no-logs` refuses any tracked file under a `logs/` folder) |
  | `semola-watch` | `watch` | file watching (`notify`, `notify-debouncer-full`): folders and single files, folder-name exclusions, a poll fallback; batches of created, modified and removed paths |
  | `semola-pty` | `pty` | terminal sessions (`portable-pty`): the default shell per system (`shell`), spawn, write, resize, kill, `kill_all`; output as UTF-8 text never split inside a character (`chunk`); watermark flow control (`flow`: pause above 100000 bytes not acknowledged, resume at 10000). On macOS and Linux `kill` sends a hang-up and returns; a shell still alive after 500 ms is ended by force, the programs it started are not; `kill_all` waits for every shell, at most 3 s in all, so the app does not exit before them. After a kill the output is read on and dropped, since on macOS a program cannot end while its output is unread; on macOS and Linux the exit is sent as soon as the shell has ended, without waiting for programs left behind; no lock is held while waiting for a program, so `kill_all` keeps its limit even if one never ends (CR-002) |

  Later: `search`.
- **A BE4FE module never calls another BE4FE module.** When one needs another's work, it goes through the core:
  - **shared state** in the Session: for example, the scope of reachable paths;
  - **interfaces** (Rust traits) that the core defines and a module implements. The app wires the implementation at start, and the caller sees only the trait;
  - **events** the core publishes: for example, roots changed.
- A BE4FE crate depends on `semola-core` and on external crates only, also in its tests. The compiler then enforces the rule: a module that imports another does not build. After A3 no BE4FE module needs another's work, so no trait or event exists yet; `semola-watch` and `semola-pty` need none either (the scope check and the terminal log stay in the gateway, which uses the core's `TerminalLog`); the next one (`search`) adds them to the core when it needs them.
- The IPC types of a BE4FE crate derive `ts_rs::TS` and, for the contract test, `serde::Deserialize` under its `bindings` feature. Only the app's dev-dependencies enable it, so `ts-rs` is never in a release build.
- Each crate's tests run alone: `cargo test -p semola-files` (and so on). They use the core's `Scope` and its `test-support` `TempDir`: the BE4FE functions take the parts of the Session they need, not the Session.

### Core

The `semola-core` crate holds two things.

1. The **Session**: the shared state of one app run. It is described in [Session](#session).
2. The **primitives** every module may use:
   - `IpcError`;
   - path canonicalisation and the scope check;
   - atomic file writes (`fsutil`);
   - text encodings (`encoding`, stateless);
   - JSON with comments (`jsonc`, since m1-themes: workspace files and user themes);
   - redaction;
   - logging and the content API;
   - the data-dir resolution.

The core publishes Session changes as events, which the gateway forwards to the FE. The FE keeps a copy and never owns session state.

## Session

| Field | Content | Today |
| --- | --- | --- |
| data dir | resolved data directory, portable or not, warnings | `Session.data_dir` (A1) |
| scope | picked files, workspace roots, data dir; the authority on what may be read or written | `Session.scope` (`semola_core::scope`, A1) |
| workspace | the open workspace file and its folders | front-end store and `Scope` roots |
| settings | resolved settings (user and workspace levels) | front-end store |
| log context | launch id, log file, content-capture config | `Session.log`, `Session.log_file` (A1) |
| startup | files, folders and workspace named on the command line | `Session.startup` (`semola_core::startup`, A1) |

The following stay in the module that owns them:
- **editor buffers**: the text, undo history and selections stay in the FE (CodeMirror), for speed;
- **resources**: large-file read and write sessions, the close guard, and later PTYs and watchers. Each BE4FE module keeps its own and registers it with the Session only when another module must see it.

Since A1 the app builds the Session at start (`semola_core::Session::new`) and manages it as one Tauri state. The module resources are separate states: `dialog::Guard`, `large::Sessions`, and `StartupHandout` (the command line's files and workspace, handed to the FE once). The workspace and settings fields are not in the Session yet: the back end does not own them until A3.

## Module map

Rust: `src-tauri` is a Cargo workspace. The app crate (`src-tauri/src`) is its root, `src-tauri/crates/core` is the `semola-core` crate (A1) and the BE4FE crates are next to it (A3). Today:

| Module today | Layer | Target |
| --- | --- | --- |
| `lib.rs` (module list, setup) | gateway | done (A2) |
| `gateway/` (28 commands at A2, 30 since xdg-portal-dialogs, 32 since m1-file-watching, 43 since m1-suggest-save-format, 47 since m1-layout-persistence, 49 since m1-remember-session; `window`, without commands: the main window comes back as it was left; `invoke_handler!`, bindings and contract tests) | gateway | done (A2) |
| `log_plugin.rs` (builds the `tauri-plugin-log` plugin) | gateway | gateway |
| `crates/dialogs` (`semola-dialogs`, former `dialog.rs`) | BE4FE | done (A3) |
| `crates/files` (`semola-files`: former `files.rs`, `large.rs`) | BE4FE | done (A3) |
| `crates/workspace` (`semola-workspace`, former `workspace.rs`; `rename_file` since m1-suggest-save-format: a file renamed in its own folder, in scope, never a link or folder, an existing name only with `replace`; `recent` since m1-layout-persistence: the last project in `recent.json`, written by Rust alone and out of the scope of every command, so that no save or rename changes by mistake what the next start makes reachable; a workspace file opens only if the user chose it, in its dialog, on the command line or as the last project: `Scope::check_workspace`; `renamed`: a folder of a project without a file that only got another name is found beside the old one by its number on the disk and the time it was made, kept in `recent.json`, never by its name; the folders a chosen file may open are those it listed then, `Scope::listed` and `Workspace::check_listed`, m1-page-limits; none of these is a full barrier against hostile code in the page, which has the terminal) | BE4FE | done (A3) |
| `crates/settings` (`semola-settings`, former `settings.rs`; allowed data files `settings.json`, `language-learning.json`, `save-format.json`; `state` since m1-layout-persistence: `state/<hash>.json` per workspace, one section per subject, the name made in Rust from the paths; since m1-remember-session `session.json`, one for the app, with the terminal tabs and the values of the epoch converter, and `window.json`, the size, place and state of the window, written by Rust alone and out of the scope of every command) | BE4FE | done (A3) |
| `crates/log` (`semola-logs`: `access`, former `log_access.rs`; `retention`) | BE4FE | done (A3) |
| `crates/watch` (`semola-watch`) | BE4FE | new (m1-file-watching) |
| `semola-core`: `Session`, `scope`, `startup`, `data_dir`, `ipc_error`, `fsutil`, `encoding`, `redact`, `logging`, `content` | core | done (A1); no Tauri dependency |

The FE matches the sub-layers above (A4). The shell's `src/app/startup.ts` brings the editor's documents and the workspace together at start, and `src/app/watch.ts` sends Rust the watched set (workspace folders, open files, exclusions) and hands each `files-changed` batch to the tree and the documents, so no feature imports another; `src/lib/contributions` is a platform module.

## Rules and the check

- `docs/architecture/layers.json` maps every module to its layer and lists the allowed directions:
  - gateway → BE4FE, core;
  - BE4FE → core;
  - core → core;
  - shell → feature, platform, shell;
  - feature → platform;
  - platform → platform.
- `npm run check:layers` (`scripts/arch/check-layers.mjs`) reads two kinds of dependency:
  - Rust `crate::…` uses outside `#[cfg(test)]` blocks, and uses of the workspace's other crates by name (`semola_core::…`); each crate in `layers.json` → `crates` counts as one module of its layer;
  - FE imports outside `*.test.ts`.

  It fails on any violation.
- **Baseline** (`docs/architecture/baseline.json`): the violations known on 2026-12-11, each with the task that removes it. A listed violation does not fail the check. A listed violation that no longer occurs **does** fail it, so the entry is removed in the same change. The baseline only shrinks: adding an entry needs the owner's approval in a plan.

The baseline is empty since A4 (2026-12-11):
- A1 removed Rust `dialog → files`, `dialog → workspace`, `dialog → lib` and `workspace → files`;
- A3 removed `files → large`, now inside `semola-files`; the check also fails if one BE4FE crate uses another;
- A4 removed FE `lib/editor → lib/workspace` (start-up moved to the shell) and `lib/log.ts → @tauri-apps/*` (log client in `lib/ipc`).

## Languages

`src/lib/languages` (platform, m1-language-registry) knows which language a document is written in:
- **`registry.json`** is generated, never edited by hand: `python3 scripts/languages/generate.py` downloads `languages.yml`, `heuristics.yml` and `popular.yml` of GitHub Linguist at the commit pinned in the script (v9.8.2, MIT, see `docs/DEPENDENCIES.md`) and writes every programming, markup, data and prose language: id (the name lowercased, `+` as `p`, `#` as `sharp`: `cpp`, `csharp`), name, type, extensions, file names, interpreters, `loader` and `mime` (Linguist's CodeMirror mode and its MIME dialect, the key of the syntax loaders), `saveExtension`, group; the popular languages; the heuristics. Reading YAML needs PyYAML (development only).
- **Heuristics are translated, not dropped.** `scripts/languages/rubyregex.py` rewrites each Ruby (Onigmo) pattern as an equivalent JavaScript one: line anchors and the dot as Ruby means them (only `\n` ends a line), `\A`/`\z`/`\Z`, ASCII `\s` and `\h`, inline and scoped `(?i)` and `(?m)`, possessive quantifiers, class intersections; a list of patterns is Linguist's `Regexp.union`. A construct it does not know stops the generator, which also compiles every result with Node. `scripts/languages/test_generate.py` (in CI) checks each construct on cases written from Ruby's semantics. To update Linguist: change the commit and tag in `generate.py`, run it, run `npm run verify` and `python3 scripts/languages/samples_check.py <linguist>/samples` (local, a sparse checkout of Linguist's samples), and compare the report with the last one in the task's evidence.
- **`detect.ts`** has no runtime import (`createDetector(registry)`), so the samples check runs it in Node as it is. Steps: override, file name, extension, `#!` interpreter, heuristics on the first 50 KB, fallback order (popular, primary extension, name), content sniff, plain text; the result says which step decided. `index.ts` builds the app's detector.
- **`learning.ts`** keeps the user's corrections in `language-learning.json` (data directory, read and written through `read_settings`/`write_settings`, schema `version` 1): per kind of file (`ext:`, `name:`, `interpreter:` key) the languages chosen, and per language a model of words (counted per corrected file) and of the words that follow them, bounded (500 words per file, 20 following words per word, 5,000 words per language). `apply` is the learned step after detection; `suggest` and `nearest` are ready for completion (T32) and auto-correction (M2) and not wired yet. The setting `languages.learning` turns it off. `recordCorrection` is called by the language choice (m1-language-picker) for remembered choices only.
- **Documents** (`lib/editor/documents.ts`) detect their language when read and on Save As (`detectDocumentLanguage`, logging `doc.language {id, by}`); the status bar shows its name.
- **Untitled documents** (m1-untitled-files) have the path `""` (`isUntitled`): not watched, read again or renamed. Their language is detected 300 ms after a change and sticks while the text gives none; every save goes through `saveUntitled`, one Save As dialog per document, and the first successful write gives them their path.
- **Language choice** (m1-language-picker). `lib/languages/associations.ts` reads the setting `files.associations` (a file's own path, else the longest `*.ext`; unknown ids skipped); the shell follows the setting into a holder and asks the documents to decide their languages again. `detectDocumentLanguage(path, text, sessionChoice)` passes the session choice (`OpenDocument.languageOverride`, kept on reload, dropped on Save As) or the association as detection's `override` step, so `doc.language` is the choice everywhere and `languageBy` is `override`. The command (`app/commands/language-mode.ts`) writes the association to the workspace file (`WorkspaceStore.updateSetting`, the file's `settings` object) or to the user `settings.json`, and records a correction only when the remembered choice differs from `detectedLanguage` (detection alone).
- **Highlighting** (m1-syntax-highlighting) is in the editor feature. `lib/editor/highlight.ts` maps each (mode, MIME) pair to a literal `import()` of a first-party `@codemirror/lang-*` parser or a `@codemirror/legacy-modes` stream mode, so Vite emits one chunk per package or mode and the entry chunk holds none; only the `Language` is taken, never a package's editing extensions. `PLAIN_MODES` lists the modes without a CodeMirror 6 port. `applyHighlight` puts the loaded language in a per-editor compartment when a document is shown and when its language changes, only while it is still shown, never for large documents; a failed load leaves it plain. `highlight-coverage.test.ts` checks that every registry language resolves to a loader or is plain and that every loader loads (`HIGHLIGHT_COVERAGE_OUT=<file>` writes the report). Colors: `lib/editor/syntax.ts` maps Lezer tags to the `--wb-syntax-*` variables, whose values are the color theme's `syntax*` tokens (see [Themes](#themes)).
- **Autocomplete** (m1-autocomplete-basic) is in the editor feature. `lib/editor/completion.ts` gives the shown document its suggestions like its colors: a compartment, filled on first use and only while the document is still shown. `completion-sources.ts`, loaded then with `@codemirror/autocomplete`, merges the sources into one list: keywords, words within 100,000 characters of the cursor, symbols (from the syntax tree for JSON and XML, from the language packages for HTML, CSS, Less and Sass) and `learning.suggest`. One word appears once, with the highest place its sources give it. The list narrows without a new request while the word goes on. The keyword lists, one JSON file per loader key in `lib/editor/keywords/`, are generated and never edited by hand: `node scripts/languages/keywords.mjs` parses each word of a stream mode's source with the mode itself, or reads the keyword nodes of a Lezer grammar, and merges `scripts/languages/keywords-extra.json`; `--check` runs in `npm run verify`, so an update of the packages shows what changes. The settings are read at each request through `completion-options.ts`, which the app root connects to `SettingsStore.getFor(key, language)`: the only reader of the `[language]` blocks today.

## Themes

Added by m1-themes.

- **Engine** (`app/style/themes.ts`): a subset of the VS Code color theme JSON becomes a `Palette`, the 54 tokens the shell and the editor read as `--wb-*` CSS variables. `COLOR_IDS` maps workbench color ids to tokens (`semola.<token>` for the rest), `SYNTAX_SCOPES` maps TextMate scopes to the 17 syntax tokens (most specific scope wins), translucent colors are mixed over the editor background, and missing tokens come from Semola Classic. `themeJson` writes a palette back in the same format.
- **Bundled themes** (`src/themes/*.json`, indexed by `app/style/bundled-themes.ts`): six families, light and dark. `tokens.ts` `PALETTES` are Semola Classic's, the default and the base. `bundled-themes.test.ts` holds every theme to the `TEXT_ON` contrast pairs at 4.5:1.
- **Controller** (`app/style/scheme.ts`): the family from `ui.theme`, the variant from `ui.colorScheme` and the OS (`prefers-color-scheme`), with a fallback to Semola Classic; `preview()` for **Color Theme…** (`app/commands/theme.ts`, through `QuickPick`'s `onactive`); one `ui.theme` event per change.
- **User themes** (`app/style/user-themes.ts`): Rust `list_user_themes` (`semola-settings`) reads `<data>/themes/*.json` (no subfolders or links, 100 files, 1 MB each, JSON with comments through `semola_core::jsonc`) and returns objects and per-file errors; the front end parses them like the bundled ones and adds their families after the bundled ones (a bundled id is never replaced).
- **Title bar** (m1-title-bar): the main window is not created from the configuration (`create: false`): `lib.rs` `create_main_window` builds it in `setup` from that configuration, without system decorations on Linux and Windows unless the user's `window.titleBarStyle` is `native` (`native_title_bar`); `tauri.macos.conf.json` keeps macOS's buttons over an overlay title bar. The choice is made before the window is shown because under KWin Wayland decorations added later never appear; a change of the setting applies at the next start. `app/TitleBar.svelte` draws the bar in the `title*` tokens (a theme without them takes its own tab strip colors, `DERIVED` in `themes.ts`); Tauri's `data-tauri-drag-region` script drags and maximizes, `tauri-runtime-wry` resizes from the edges. `lib/ipc/window.ts` wraps the window controls; the capability grants only start-dragging, minimize, toggle-maximize and close. `app/title-bar-style.ts` takes the bar in use from the window (`isDecorated`) and, when the setting changes, says that it applies at the next start. `lib/ui/Dropdown.svelte` (in `app/` until m1-epoch-converter) replaces native `<select>` elements, whose list WebKitGTK draws in the desktop's GTK colors; a test keeps them out of the components.
- **Syntax palettes** (m1-syntax-palettes). `lib/editor/syntax.ts` gives each Lezer tag one of 32 categories; a category's color is `var(--wb-syntax-c-<id>, <parent category>, var(--wb-syntax-<theme token>))`, so with no palette every tag shows its theme token. Highlighted editors carry `data-language`. `lib/editor/palettes.ts` is the palette model (v1, validated colors and ids) and turns stacked palettes into one stylesheet: root variables for the general colors, `.cm-editor[data-language="<id>"]` rules for exceptions (a higher layer's general color also beats a lower layer's exception). `app/style/syntax-palette-controller.ts` stacks the active family's adjustments and the active palette (`editor.syntaxPalette`) for the theme's variant, following the theme controller's `onChange`. Files: `semola-settings` `list_syntax_palettes`, `write_syntax_palette`, `delete_syntax_palette` (only `<data>/syntax-palettes/<id>.json`, ids `[a-z0-9][a-z0-9-]{0,63}`, atomic). The tab is `app/SyntaxColorsView.svelte` (a special tab like Settings) with `app/ColorPicker.svelte`; export and import (`app/style/palette-import.ts`) go through the scoped `pick_save_file`/`write_file` and `pick_open_file`/`read_file`; a test keeps native color inputs out of the components.
- **File icons** (m1-file-icons). `lib/ui/file-icons.ts` chooses the icon from the name alone: special names, `files.associations`, the language of the registry, then the extension of what is not a language; an open document passes its language. `lib/ui/FileIcon.svelte` draws the shapes; a language's letters are drawn by the style sheet, so they are not text of the row or the tab. `lib/ui/file-colors.ts` gives each kind one syntax category (the palette's color, else the theme's) and moves it toward black or white until it reaches 4.5:1 on every background of its place (`SIDEBAR` with hover and selection, `TABS`); the place sets the results as `--file-<category>` (`--file-<category>-faint` for the names of hidden entries, faded only as far as they can be read) and follows theme and palette with `followTheme`. `src/app/style/file-colors.test.ts` checks every bundled theme.

## Shared files and contributions

Since A4 the commands, default keys, settings and texts are **contributions**:
- `src/lib/contributions` (platform) defines a contribution (`commands`, `keys`, `settings`, `messages` per locale) and `mergeContributions`. The merge fails on a module listed twice, on a command, setting or text declared by two modules, on a key bound to a command nobody declares, and on locales with different keys.
- A module keeps its contribution in its own folder: `contributions/index.ts` with `commands.json`, `keymap.json`, `settings.json` and `locales/{en,it}.json` as needed. It holds what only that module's files use. Since feature-views:
  - `src/lib/editor/contributions`: the editor area, tab strip and find widget's commands (tabs, find), keys and texts;
  - `src/lib/workspace/contributions`: the five workspace commands, the setting `files.watcherExclude` and the workspace dialogs' and setting's texts;
  - `src/lib/explorer/contributions`: Refresh, Collapse All, New File, New Folder, the settings `explorer.showHiddenFiles` and `explorer.colorNames` and the explorer's texts;
  - `src/lib/statusbar/contributions`: the status bar view's own texts;
  - the shell's `src/app/contributions/workbench`: everything else (layout, files, preferences, logs, encoding, indentation, selection and go-to, the palette, the settings editor, the questions, shared categories, and texts used by more than one module).
- `src/app/contributions.ts` merges them in a fixed order, `workbench, editor, workspace, explorer, statusbar`: the settings editor's order (the palette sorts commands by label) and installs them in the platform's contribution points (`setCommands`, `setKeymap`, `setSettings`, `setCatalogs`). `main.ts` imports it before mounting; Vitest does the same through `src/app/test-setup.ts`.
- `src/app/contributions/reference/` keeps the catalogs as they were before A4; a test checks that the merged result still equals them: the same commands and key bindings (order not compared), the settings in order (feature-views moved `explorer.showHiddenFiles` after `zenity.prompt`), the same texts. Change the reference in the same change that adds or edits a command, key, setting or text.
- **Views live with their feature** (feature-views): `src/lib/editor` has `CodeEditor`, `EditorArea`, `TabStrip` and `FindWidget`; `src/lib/explorer` has `Explorer`; `src/lib/statusbar` has `StatusBar`. The shell mounts them and passes their data. A feature view never imports another feature: the explorer takes the workspace through an interface it declares (`ExplorerWorkspace`), and shared components are in the platform (`src/lib/ui`). The shell keeps its own views: layout (activity bar, side bar, panel, splitters), the palette, quick pick, input box, the settings editor and the questions.
- **Command handlers.** A feature declares its own commands' handlers next to its views (`src/lib/editor/find-commands.ts`, `tab-commands.ts`, `src/lib/explorer/commands.ts`, `src/lib/workspace/commands.ts`). Each takes a small context interface declared in the feature (for example `TabContext`: the documents, the editor's focus, the edit flush) and returns `CommandHandlers` (platform types in `src/lib/commands/registry.ts`); the shell passes its `WorkbenchContext`, which satisfies those interfaces. The shell's own handlers stay in `src/app/commands/` (layout, files, preferences, logs, encoding, indentation, selection, and the explorer actions that join the documents, the editor, the tree and the workspace). `registerHandlers` registers them all in the catalog's order. `Workbench.svelte` keeps the state the views are bound to (the find box, Go to Line, the palette, the quick pick, messages).

## Limits of the page

What the page may do is decided outside it (m1-page-limits; for users, [SECURITY.md](../SECURITY.md#what-the-page-may-do)):

- **Where it may go:** `gateway::page` allows the app's own address (and the development server under `tauri dev`) and refuses navigation, new windows and downloads. Links open in the system browser, through `open_url`. WebView2 sends the request of a navigation before it asks: on Windows it is started with a name resolver that leads nowhere (`webview2_args`), and with a data folder that goes with its options.
- **Content policy** (`tauri.conf.json`) and **permissions** (`capabilities/default.json`): both lists are written again in a test, so loosening one is a visible choice. No group such as `core:default`.
- **Trusted Types:** only Svelte's own policy, `svelte-trusted-html`, may make HTML. A library that needs another one is to be discussed first. A webview that does not know the rule ignores it.
- **ESLint** refuses `{@html}`, `innerHTML`, `srcdoc` and the other usual ways to make HTML from text, `eval` and `new Function` in `src`. It reads names: it is a reminder, not a barrier.
- **The real app is tried:** in debug builds `SEMOLA_E2E_PAGE_LIMITS` makes the page run `page_probe.js`; `scripts/e2e/page_limits.py` wants every door refused and nothing received by its local server.
- **Not contained:** the page types in the terminal, so code running in it has the rights of the user; `open_url` opens http and https links without asking who wants it.

## Tests

| Level | What | Where it runs |
| --- | --- | --- |
| unit | inside one module: core; each BE4FE crate alone (`cargo test -p <crate>`) with the core's `Scope` and `TempDir`, later fake traits; each FE module with a fake IPC client | every pull request (`npm run verify`) |
| contract | the generated bindings are current; every gateway command called with a fixture | every pull request |
| integration | the mounted workbench with several features (Vitest), commands through the registry | every pull request |
| non-regression and end to end | scripts that start the real app and read its log (`scripts/e2e`), performance checks (`scripts/perf`) | pull requests into `env/dev`; before promotion to `main` |

A module's owner runs its unit tests. The integration and non-regression levels belong to `env/dev` (SYST TEST), and a promotion to `main` (PROD) needs them green.

## Ownership and approvals

| Area | Changes need |
| --- | --- |
| a feature, BE4FE module or its gateway commands | the module owner; today the owner of the repository |
| `semola-core`, the IPC contract, `docs/architecture/layers.json`, `baseline.json`, this document | the repository owner's approval in an approved plan |
| `.githooks/`, `skills/`, `agents/`, `instructions/` | as before: the owner's approval in a plan that names them |

A `CODEOWNERS` file maps modules to people once a second person joins. On GitHub Free it requests reviews but cannot require them.

## Related

- IPC contract and error codes: [ROADMAP.md §Frontend ↔ native IPC contract](ROADMAP.md#frontend--native-ipc-contract).
- Branches: `main` = PROD, `env/dev` = SYST TEST ([CONTRIBUTING.md](../CONTRIBUTING.md#branches)).
- Decision record: `WORKFLOW_HANDOFFS/arch-module-boundaries/THINK.md`.
