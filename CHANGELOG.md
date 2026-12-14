# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- Knowledge base, feature specification and stack decision (`docs/`).
- Agent-workflow template, project context, git hooks and repository conventions.
- Roadmap (`docs/ROADMAP.md`), including text conversions (TX-01…TX-09) and the activity log (DG-01, DG-02).
- Application scaffold: Tauri 2.13 shell with a strict CSP, Svelte 5 + TypeScript front end built by Vite, desktop, Android and iOS icon sets.
- Quality gates: ESLint, Prettier, svelte-check, Vitest and Rust unit tests, `cargo fmt` and `clippy`, all chained by `npm run verify`.
- `docs/DEPENDENCIES.md`: every direct dependency with version and license.
- Portable data directory: chosen from `--data-dir`, `SEMOLA_DATA_DIR`, the directory beside the executable (AppImage and macOS aware), or the OS config dir with a not-portable warning. `settings.json` is read and written atomically through the `get_app_info`, `read_settings` and `write_settings` commands, and the window shows the directory in use.
- Workbench layout: activity bar, side bar, editor area with tabs, bottom panel and status bar.
  - The side bar and panel are resizable (pointer or keyboard, accessible splitters) and can be toggled with Ctrl/Cmd+B and Ctrl/Cmd+J.
  - Strings go through a `t()` translation stub; layout changes are logged.
  - Xcode-like style with light and dark variants that follow the system, or the optional `ui.colorScheme` setting (`system`, `light`, `dark`).
- Editor (CodeMirror 6): open and save UTF-8 files with Ctrl/Cmd+O, Ctrl/Cmd+S and Ctrl/Cmd+Shift+S.
  - Line numbers, undo/redo, bracket matching and indentation folding.
  - BOM and LF/CRLF are kept, and saves are atomic. Native dialogs are opened from Rust, and only picked files are reachable.
  - Unsaved changes are protected on open and on window close.
  - Requires Rust 1.94 (`tauri-plugin-dialog`).
- Continuous integration (GitHub Actions):
  - `npm run verify` and a debug build on Ubuntu 22.04, Windows and macOS for pull requests, and Ubuntu only for pushes to `main`;
  - an MSRV check with Rust 1.94, validation of changed workflow handoffs, and actionlint;
  - actions pinned by SHA, read-only permissions.
- Portable packages on version tags (GitHub Actions), attached to a draft pre-release with `SHA256SUMS.txt`:
  - Windows x64 zip with the bare exe, macOS universal zip with the `.app`, Linux x86_64 AppImage and tar.gz, each with its data folder;
  - every package is started once on its OS in CI;
  - the Windows exe was checked by hand on a clean Windows 11 VM, and the Linux packages on Fedora.
- Version `0.1.0-alpha.1`.
- Activity log in `<data>/logs/`:
  - one file per launch, with lifecycle, crash, settings, environment and content events (1 MB cap with SHA-256) and terminal session files;
  - passwords, usernames and session tokens are redacted in Rust before writing;
  - settings `log.captureContent` and `log.level` (also `SEMOLA_LOG`, `--log-level`);
  - retention of 14 days, 20 launches and 500 MB;
  - `*.log` and `logs/` are git-ignored, and `npm run check:no-logs` runs in `npm run verify`.

- English and Italian interface (`src/lib/i18n/locales/`):
  - the language follows the operating system, or the `ui.locale` setting (`system`, `en`, `it`), and changes live, CodeMirror's own texts included;
  - an EN / IT item in the status bar switches the language and saves `ui.locale` in `settings.json`, keeping the other settings;
  - tests check that both catalogs have the same keys and placeholders, and that components contain no text outside the catalogs.
- Performance baseline and budget check (`docs/PERFORMANCE.md`):
  - the app logs `workbench.ready` after its first painted frame and `editor.ready` when the first editor takes focus;
  - `npm run perf:check` (`scripts/perf/`, needs psutil) measures the cold start, the idle RAM of the whole process tree and the package sizes over 5 runs, and checks them against per-OS budgets with a 10 % tolerance;
  - CI runs it on Linux for pushes to `main`, and the release workflow on all three OS; over-budget values are warnings until three CI runs in a row are within budget;
  - budgets set by the owner from the measured baselines: cold start 1.5 s on Linux and Windows, 2.0 s on macOS; idle RAM 475 / 350 / 240 MiB (Linux / Windows / macOS); packages 15 MiB, AppImage 90 MiB.
- Layered settings (`src/lib/settings/`):
  - `schema.json` is the single source of each setting's type, allowed values, default, level and description; a Rust test keeps the `log.*` defaults in line with it;
  - values resolve default < user (`settings.json`) < workspace < `[language]` blocks; objects merge key by key, lists and other values replace; the workspace level and language blocks are modeled and tested, ready for when workspaces and language detection arrive;
  - an invalid value is ignored for the level below, shown in a status-bar warning (count, and a tooltip with each key, value, reason and the value used) and logged once as `settings.invalid`;
  - the color scheme and the language follow the settings store, and the EN / IT switch saves through it.
- Settings editor: a Settings tab in the editor area, opened by the gear in the activity bar or Ctrl/Cmd+, :
  - rows generated from the schema, with titles, descriptions and value names translated (EN / IT);
  - search over keys, titles, descriptions and value names, in the interface language and English;
  - changes saved at once into `settings.json` (other keys kept), invalid input never written, a Modified marker and Reset to default per setting;
  - Open settings.json opens the file in the editor (creating it as `{}` when missing), and saving it there applies the settings at once.
- Commands and command palette (`src/lib/commands/`):
  - a command registry: every workbench action is a command with an id, a translated title and category, and a condition; runs are logged as `command.run`;
  - the default keymap is data (`keymap.json`, VS Code format, per OS), with tests that no key is bound twice or clashes with the editor's keys; new keys Ctrl/Cmd+Shift+E (Show Explorer) and Ctrl/Cmd+Shift+F (Show Search);
  - the command palette (Ctrl/Cmd+Shift+P, F1): fuzzy search on the translated and English titles with highlighted matches, shortcut hints, commands used in this session first, keyboard and screen-reader support.
- Log access (palette, category Developer):
  - Open Logs Folder opens `<data>/logs` in the system's file manager, from Rust only through `tauri-plugin-opener` 2.7.3; the window gets no opener permission;
  - Copy Current Log Path, with the path shown in the status bar when the clipboard is refused;
  - Add Log Marker… writes a note to the log (`log.marker`) from a palette-style box, and warns when the running log level would drop it;
  - a Full log status-bar item while content capture is on, which opens Settings at the log settings;
  - status-bar messages for confirmations and warnings.
- Tabs and the document manager (`src/lib/editor/documents.ts`, `src/app/TabStrip.svelte`):
  - several open files, each with its own editor state: switching tabs keeps text, selection, scroll and undo history;
  - a tab strip with the unsaved-changes dot, close button, middle-click close, sideways scroll and a tab menu (Close, Close Others, Close All, Move Left/Right, Keep Open);
  - Save / Don't Save / Cancel when a tab with unsaved changes is closed (native dialog, `confirm_save`);
  - reorder by pointer drag or keys; preview tabs (italic, replaced by the next preview) ready for the explorer;
  - commands and keys: Close Editor (Ctrl/Cmd+W), Close Other/All Editors, Next/Previous Editor (Ctrl+PageDown/PageUp, Ctrl+Tab/Ctrl+Shift+Tab; Cmd+Alt+Right/Left on macOS), Move Editor Left/Right (Ctrl/Cmd+Shift+PageUp/PageDown), Keep Editor Open;
  - the Settings tab is a tab of the strip.
- Encodings and line breaks (`src-tauri/src/encoding.rs`, `src/lib/editor/encodings.ts`):
  - every WHATWG encoding (38) through `encoding_rs` 0.8.44, with detection by BOM, UTF-16 without BOM, UTF-8 and a `chardetng` 1.0.0 guess;
  - files are saved in their own encoding, BOM and line breaks; a character the encoding cannot represent stops the save and is named with its line and column;
  - LF, CRLF and CR, with mixed line breaks reported and the most frequent one written on save;
  - File: Change File Encoding (Reopen with Encoding, Save with Encoding) and File: Change End of Line Sequence, in a palette-style quick pick with encoding descriptions in English and Italian;
  - binary files open read-only with a notice;
  - the status bar shows the real encoding and line breaks.
- Status bar items (`src/lib/statusbar/items.ts`):
  - a small API to register, update and remove items, with an optional command run on click (`source: "statusBar"`);
  - cursor with the selected-character count, indentation, encoding, line breaks and language (Plain Text), in VS Code's order; each opens its command except the language;
  - Go to Line/Column (Ctrl/Cmd+G): `42` or `42:7`, clamped to the file, with a message on bad input;
  - per-file indentation, detected on open (tabs or 1–8 spaces), with Change Indentation, Indent Using Spaces, Indent Using Tabs and Detect Indentation from Content (category Editor); changing it never marks the file modified.
- Find and replace in the file (`@codemirror/search` 6.7.3, MIT):
  - a VS Code-style box at the top right of the editor, opened with Ctrl/Cmd+F (Find) or Ctrl+H / Cmd+Alt+F (Replace); the selection fills Find, a multi-line selection searches inside it;
  - match case, whole word, regular expressions with groups (`$1`, `$&`) and a translated message for an invalid one, preserve case, find in selection, all matches highlighted and an `N of M` count;
  - F3 / Shift+F3 (Cmd+G / Cmd+Shift+G on macOS), Alt+C/W/R/P/L for the options, Replace and Replace All (one undo step); read-only files can be searched, not replaced;
  - logged as `find.search` (length, options, count; not the text) and `find.replace`.
- Multi-cursor: Alt+Click adds a cursor, Shift+Alt+drag selects a column; Add Cursor Above/Below, Add Selection to Next Find Match (Ctrl/Cmd+D) and Select All Occurrences (Ctrl/Cmd+Shift+L), category Selection; `keymap.json` gains VS Code's `linux` field for keys that differ on Linux.
- Large-file mode (`src-tauri/src/large.rs`, `src/lib/editor/large.ts`):
  - settings `files.largeFileThresholdMB` (20) and `files.maxFileSizeMB` (256); files above the first open in plain mode, files above the second are refused with the size, the limit and the setting's name;
  - read in 4 MB chunks with streaming decoding (every encoding, BOM, UTF-16, line breaks cut across chunks) through `read_file_chunk`, with a banner, a percentage and a progress bar, read-only until loaded and outside the undo history;
  - saved in chunks through `write_begin`, `write_chunk`, `write_commit` and `write_abort`, atomic like every save;
  - no folding or bracket matching, indentation from the first 1 MB, find counted after a pause; a `largeFile` facet for later features;
  - log events `file.load` (time, chunks, longest main-thread stall) and `editor.inputLatency`; only the first 1 MB of the text is logged.
- Files named on the command line (`semola-code <file>...`) open at start.
- `scripts/perf/large_file.py`: opens a generated 100 MiB file in the release build, times it from the log, and checks the budgets (Linux: 15 s, longest stall 250 ms, warn mode); run by the CI `perf` job with the perf scripts' unit tests.
- Explorer and multi-root workspaces: the Explorer view lists the workspace folders in an accessible, windowed tree (folders first, hidden files shown, links outside the folders dimmed); a click opens a preview tab, a double click keeps it; Refresh, Collapse All and Remove Folder from the context menu.
  - `.semola-workspace` files (JSONC) with folders and settings: Open Workspace…, Save Workspace As…, Close Workspace and Add/Remove Folder to/from Workspace in the palette; the file's settings are the workspace level.
  - Setting `explorer.showHiddenFiles` (default `true`).
  - The command line also takes folders and a workspace file.
  - `scripts/e2e/explorer.py`, an end-to-end check run in CI on Ubuntu under Xvfb.
- New File and New Folder in the explorer (m1-explorer-create): the name is typed in a row under the folder (header buttons, a folder's context menu, palette); any name, nested `x/y`; never over an existing path; a new file opens in a tab.
  - Name rules checked while typing (`src/lib/explorer/names.ts`) and by Rust (`semola_workspace::names`), tested on the same cases (`src/lib/explorer/name-cases.json`); names Windows does not allow are refused on Windows and warned about on Linux and macOS.
  - New command `create_entry` (`semola_workspace::create_entry`, inside the workspace folders only) and log event `explorer.create`.
- File watching (m1-file-watching): changes made by other programs show up at once.
  - The explorer lists a changed folder again.
  - An open file without unsaved changes is read again, keeping the cursor line and column.
  - A file with unsaved changes, or a large one, gets a bar above the editor, its buttons grouped at the right: Reload (the main action), or Keep mine (the next save writes over the disk).
  - A deleted or renamed file's tab stays, its name struck through ("(deleted)" in the tooltip and for screen readers); saving creates the file again.
  - The app's own saves are recognised and ignored.
  - Setting `files.watcherExclude` (folder names, default `.git`, `node_modules`, `target`).
  - New crate `semola-watch` (`notify` 9, `notify-debouncer-full` 0.8, 300 ms debounce; each folder watched alone on Linux, so excluded folders cost no inotify watch; polling every 2 s where native watching fails), command `set_watched`, event `files-changed`.
  - Log events `watch.set`, `watch.change` (counts only), `watch.fallback`, `doc.reload`, `doc.externalChange` and `doc.deleted`; `scripts/e2e/explorer.py` checks a change and a deletion outside the app.
- Settings in sections (m1-settings-ui CR-001, owner request): Appearance, Editor, Files and explorer, Language, Activity log, Advanced (`section` in each setting's schema entry), a side index with counts and the section in view, collapsible sections kept closed while the app runs; search shows only the sections with matches.
- Settings and Syntax Colors make room (m1-syntax-palettes CR-002, owner request): opening them closes the explorer, which opens again on returning to a file unless the user toggled it (`layout.toggle` via `tab`); Light/Dark in the Syntax Colors tab now switches the whole app and saves `ui.colorScheme`.
- Syntax Colors tab made simpler (m1-syntax-palettes CR-001, owner request): one variant at a time with a Light/Dark switch and one larger preview, ten essential categories with the other 22 under More categories, a click on a word of the preview opens its category's color, one **Apply to** (Not applied, All themes, Only \<theme\>) instead of Use and Adjustments; the import logs `source: palette-file` for our format.
- Syntax color palettes (m1-syntax-palettes, TH-04): the **Syntax Colors** tab (command Syntax Color Palettes…, link in Settings) makes named palettes of 32 categories with light and dark colors, general plus per-language exceptions, an app-drawn color picker, previews and contrast warnings; a palette is used over every theme (`editor.syntaxPalette`) or saved as one theme family's adjustments; export to a file and import of our format or a VS Code theme's syntax colors. Files in `<data>/syntax-palettes` through the new Rust commands `list_syntax_palettes`, `write_syntax_palette`, `delete_syntax_palette`. Markdown headings and links now show the theme's heading and link colors (a second style rule used to replace them). Log events `palettes.list`, `syntax.palette`, `palette.write`, `palette.delete`, `palette.file`, `palette.export`, `palette.import`.
- Title bar drawn by the app (m1-title-bar): in the theme's colors on Linux and Windows, with drag, double-click to maximize and minimize/maximize/close buttons; macOS keeps its buttons. Setting `window.titleBarStyle` (`custom` or `native`), read by Rust when it creates the main window (now `create: false`), so a change applies at the next start. Theme tokens `titleBg`, `titleText`, `titleMuted` (`titleBar.*` ids). Settings drop-downs and checkboxes drawn in the theme's colors. The main window gains four window-control permissions. Log events `window.titleBar`, `window.control`.
- Color themes (m1-themes): six families, light and dark, our own palettes: Semola Classic (default, the original colors), Semola (Google-like), GitHub Style, Solarized Style, Modern and Gruvbox Style; every bundled theme passes 4.5:1 contrast.
  - Setting `ui.theme` (the family); light or dark still follows `ui.colorScheme` and the OS. **Color Theme…** previews each family while moving through the list.
  - User themes in `<data>/themes/*.json`, a subset of VS Code's color theme JSON (comments allowed), read by the new read-only command `list_user_themes` (100 files, 1 MB each); `strip_jsonc` moves to `semola_core::jsonc`.
  - Log events `ui.theme` (replaces `ui.colorScheme`), `theme.pick`, `themes.list`, `theme.users`, `theme.user`.
- Language choice (m1-language-picker): **Change Language Mode…** in the command palette and on a click of the status-bar language, with **Auto Detect**.
  - The choice is kept only now, for the file, or for every file with its extension; the last two are saved in the new setting `files.associations` (a full path or `*.ext` to a language id), in the workspace file when one is open, otherwise in `settings.json`. Open files follow changes of the setting.
  - The choice wins over detection; a remembered choice that differs from detection is a correction the detection learns from. Log event `language.pick` (no path or text).
- Syntax highlighting (m1-syntax-highlighting): 301 languages, each loaded the first time a file of that language is shown.
  - CodeMirror's own parsers for the common languages (18 `@codemirror/lang-*` packages) and `@codemirror/legacy-modes` for the others, all MIT, pinned; `@lezer/highlight` declared. The registry gains each language's MIME dialect. Languages without a CodeMirror 6 mode and large files stay plain.
  - Syntax colors in the light and dark palettes, Modern style with our own values, at least 4.5:1 contrast; log event `highlight.load`.
  - The app's entry chunk grows by 50 KB (shared highlighting code); the languages are 100 separate chunks.
- Language registry and detection (m1-language-registry): every document knows its language, shown in the status bar with how it was found.
  - `src/lib/languages/registry.json`: 869 languages from GitHub Linguist v9.8.2 (MIT), generated by `scripts/languages/generate.py` (development only); all 450 heuristic patterns translated from Ruby to JavaScript by `scripts/languages/rubyregex.py`, none dropped; its tests run in CI.
  - Detection: file name, extension (longest first), `#!` interpreter, Linguist's rules on the first 50 KB, fallback order, content sniff (JSON, XML, HTML, YAML), plain text; on open, reopen, reload and Save As. Agrees with Linguist on 97.8% of its 3,518 samples (`scripts/languages/samples_check.py`, local).
  - Learning from corrections: `language-learning.json` in the data directory (now allowed by `semola-settings`) remembers the language chosen for each kind of file and the words of corrected files; detection's learned step uses it. Setting `languages.learning`; command **Clear Language Detection Corrections…** (per language or all, confirmed). Ready for completion (`suggest`, T32) and auto-correction (`nearest`, new M2 task T63 and feature AC-04).
  - Log events `doc.language {id, by}` and `language.learning {action, language, corrections}`, never words.
- Desktop-portal dialogs on Linux (`tauri-plugin-dialog` with `xdg-portal`, issue #31): KDE and GNOME show their own Open, Save and folder dialogs.
  - The questions use `zenity`, recommended; `dialog.backend` is logged at start, with a warning when zenity is missing.
  - Without zenity, the first question offers to install it (the command for the distribution, Copy command, Check again, No); No sets the new setting `zenity.prompt` to `declined` and is logged; the questions are then asked inside the app (tab close and window close, the latter through the `close-requested` event and the `discard_and_close` command).
  - New commands `question_support` and `discard_and_close`; `AppInfo.nativeQuestions`.
- Module architecture (ADR-0002, `docs/ARCHITECTURE.md`): layers FE → gateway → lib-BE4FE → core, decided by the owner, and `npm run check:layers` in `npm run verify`, with a baseline of today's violations that may only shrink; refactor tasks A1–A4 in the roadmap.
- Terminal back end (m1-terminal-backend, TM-01; the panel comes with m1-terminal-panel): the new crate `semola-pty` (`portable-pty` 0.9.0) starts this system's default shell on a pseudo-terminal (`$SHELL -l` or `/bin/sh -l` on macOS and Linux; `pwsh`, `powershell` or `cmd` on Windows 10 1809+) in a workspace folder or the home folder, writes, resizes and kills, with watermark flow control. New commands `terminal_spawn` (output on a Tauri channel), `terminal_write`, `terminal_resize`, `terminal_ack`, `terminal_kill`; the front end never chooses the program. Every terminal ends when the main window closes or the app exits. Each terminal's input and output are logged locally in `<data>/logs/terminal/`, redacted, with input after a password prompt hidden. Log events `terminal.spawn`, `terminal.exit`, `terminal.kill`, `terminal.killAll`, `terminal.cwdRefused`, `terminal.logError`. TypeScript client `src/lib/ipc/terminal.ts`.

### Changed

- The features' views moved out of the shell into their feature folders (feature-views): the editor area, tab strip and find widget into `src/lib/editor`, the explorer into `src/lib/explorer`, the status bar into `src/lib/statusbar`, with the commands, keys, settings and texts only they use and their command handlers; the context menu and the ready signals moved to the platform (`src/lib/ui`, `src/lib/ready-events.ts`). In the Settings tab, Show hidden files now comes after the zenity setting; nothing else changes for the user.
- Architecture refactor A2: every Tauri command is in the gateway module (`src-tauri/src/gateway/`). The front end's IPC types are generated from the Rust types with `ts-rs` (`src/lib/ipc/generated/`, checked by a test), and its client is typed against the generated command table. A contract test runs every command on Tauri's mock runtime. No behaviour change: a real start logs the same events as before.
- Architecture refactor A3: the back-end modules are five crates in `src-tauri/crates/`: `semola-files` (with large files), `semola-workspace`, `semola-settings`, `semola-dialogs` and `semola-logs`. Each depends only on `semola-core` and its tests run alone (`cargo test -p <crate>`). The layer check no longer lists any Rust violation and fails if one of these crates uses another. No behaviour change: the IPC types are the same and a real start logs the same events as before.
- Architecture refactor A4: each front-end module declares its commands, default keys, settings and texts as a contribution in its own folder; the shell merges them, the merge refuses duplicates, and a test checks the result equals the catalogs before the change. The command handlers moved from `Workbench.svelte` to one module per area in `src/app/commands/`. Start-up moved to the shell and the log client into `src/lib/ipc`, so the list of known layer violations is empty. No behaviour change: a real start logs the same events as before.
- Architecture refactor A1: `src-tauri` is a Cargo workspace with a `semola-core` crate (no Tauri) holding the Session (data directory, log context, path scope, command-line paths) and the shared primitives. The app's `AppState` is gone: commands take the Session and their module's own state. No behaviour change: a real start logs the same events as before.
- The repository is public and read-only for everyone but the owner: GitHub protects `main` and `env/dev`, interactions are limited to collaborators, fork workflows need approval, secret scanning is on.
- Branching: `main` is PROD and `env/dev` SYST TEST, the default branch. Task branches start from `env/dev` and are squash-merged into it; a merge-commit pull request promotes `env/dev` to `main`. CI runs on both branches (perf on `main` only), and `.githooks/pre-push` refuses direct pushes to them.
- Files above 10 MB are no longer refused: up to 256 MB (a setting) they open, above 20 MB in large-file mode.
- Files in encodings other than UTF-8 open instead of showing an error. Binary files open read-only instead of not opening.
- Keys, to match VS Code: Go to Line is Ctrl+G on macOS too (Cmd+G is Find Next); Select Line moves from Alt+L to Ctrl/Cmd+L (Alt+L is Find in Selection); on Linux, Copy Line Up/Down moves to Ctrl+Shift+Alt+Up/Down (Shift+Alt+Up/Down add cursors).
- The current line is no longer highlighted under a selection, so selections stay visible.
- Opening another file adds a tab instead of replacing the open file, so it no longer asks to discard unsaved changes; the window-close question names how many files have unsaved changes.
- Development method: agent-workflow upgraded from 1.5.2 to 2.0.0 (`skills/`, `agents/`, `instructions/`, `agent-workflow-docs/`):
  - the `wf` command line (`skills/agent-workflow/wf.py`) runs the step flow (`wf step`, `wf check`, `wf report`) and shows task status;
  - new plans use envelope schema 2.0, whose approval, written by the owner with `wf approve`, is bound to the plan content; existing schema 1.0 records stay valid (the validator gives the same result on all of them);
  - CI also runs the method's own tests in the `handoffs` job.

### Fixed

- `pre-push` hook no longer rejects commits that are already published on the remote.
- Rust tests that only passed on the author's Linux account now pass on Windows, macOS and CI runners: Unix-only helper, running account name in the redaction test, host-formatted paths in the data-dir test.
- Agent-workflow certifier (template 1.5.1 and 1.5.2): reads the Contingencies statement from the decision record, and recognises steps completed under earlier plan revisions.
