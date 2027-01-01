# Semola Code

A portable, cross-platform, lightweight code and text editor for Windows, macOS and Linux.
No installer and no admin rights: settings live next to the executable. The layout follows
VS Code and Xcode: left sidebar, tabbed editor, bottom panel, status bar.

## Status

Pre-alpha, milestone M1, version `0.1.0-alpha.1`. The workbench opens folders and workspace
files in an explorer and files in tabs of a CodeMirror editor, with each file's language recognised and
highlighted, an outline of structured files (JSON, XML, HTML, YAML, Markdown, TOML, INI) and an integrated terminal in the bottom panel. Portable builds for Windows, macOS and Linux are produced on each version tag
(see [Portable builds](#portable-builds)).

The repository is public: anyone can read, clone and download the code. For now only the owner changes it; see [CONTRIBUTING.md](CONTRIBUTING.md#public-repository).

- Knowledge base: [docs/KNOWLEDGE_BASE.md](docs/KNOWLEDGE_BASE.md)
- Feature specification: [docs/FEATURES.md](docs/FEATURES.md)
- Stack decision (ADR-0001): [docs/STACK_DECISION.md](docs/STACK_DECISION.md)
- Module architecture (ADR-0002): [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Roadmap: [docs/ROADMAP.md](docs/ROADMAP.md)
- Dependencies and licenses: [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)
- Performance budgets and baselines: [docs/PERFORMANCE.md](docs/PERFORMANCE.md)

## Stack

Tauri 2 (Rust backend, system webview), Svelte 5 with TypeScript, built by Vite. Planned for the
next milestones: CodeMirror 6, xterm.js and portable-pty. See ADR-0001.

## Development

Prerequisites: Node.js ≥ 22.22.2, Rust ≥ 1.94, and the
[Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS
(on Linux, the WebKitGTK 4.1 development packages).

```sh
npm ci              # install the exact locked front-end dependencies
npm run tauri dev   # run the app with hot reload
npm run verify      # every quality gate: module layers, lint, format, types, Vitest, cargo fmt, clippy, cargo test
npm run build       # build the front end into dist/
```

`semola-code [--data-dir <dir>] [<path>...]` at start, after the settings are read: a `.semola-workspace` file opens that workspace, a folder is added to the explorer, and files open in tabs, in order; in development, `npm run tauri dev -- -- -- <path>`.

`python3 scripts/e2e/explorer.py -- src-tauri/target/debug/semola-code` checks the explorer end to end on a generated fixture (two folders, hidden files, links, a workspace file) by reading the app's log; CI runs it on Ubuntu under Xvfb.

`python3 scripts/e2e/page_limits.py -- src-tauri/target/debug/semola-code` checks the limits of the page: the debug build tries to leave the app, to run code made from text and to use permissions it does not have, and every attempt must be refused. CI runs it on the three systems.

`python3 scripts/e2e/terminal.py --input -- src-tauri/target/debug/semola-code` checks the terminal end to end: it starts the debug build on a workspace folder with the full log on, has the terminal run `echo e2e"-term-"ok`, and passes when the shell started in that folder and its answer is in the terminal's log. `--input` gives the line through `SEMOLA_E2E_TERMINAL_INPUT`, which only debug builds read (the app then shows the terminal at start and types it once); `--keys` (Linux, needs `xdotool`, under Xvfb) presses Ctrl+\` and types it as a user would. CI runs both on Ubuntu and `--input` on Windows and macOS.

Single gates: `npm run check:layers`, `npm run lint`, `npm run format:check`, `npm run typecheck`,
`npm run test -- --run`, `cargo test --manifest-path src-tauri/Cargo.toml`.

**Module layers.** The code is split into four layers, FE → gateway → lib-BE4FE → core, described in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). The core is the `semola-core` crate in `src-tauri/crates/core`, without Tauri. The back-end modules are crates next to it (`semola-files`, `semola-workspace`, `semola-settings`, `semola-dialogs`, `semola-logs`); each depends only on the core, and `cargo test --manifest-path src-tauri/Cargo.toml -p semola-files` runs one alone. The gateway is `src-tauri/src/gateway/`; the front end's IPC types in `src/lib/ipc/generated/` are generated from it (rewrite them with `SEMOLA_BLESS_BINDINGS=1 cargo test --manifest-path src-tauri/Cargo.toml bindings`). `npm run check:layers` reads the Rust and front-end imports and fails on a dependency the layers do not allow (`docs/architecture/layers.json`), unless `docs/architecture/baseline.json` lists it. That list is empty since the refactor tasks A1–A4, so any violation fails the check. A new module must be given a layer in `layers.json`, or the check fails. Its tests: `npm run test:arch`. Each module declares its commands, keys, settings and texts as a contribution in its own folder, and a feature keeps its views and its commands' handlers there too (feature-views); the shell merges them (`src/app/contributions.ts`) and a test checks the merged catalogs (docs/ARCHITECTURE.md, Shared files and contributions).

## Continuous integration

GitHub Actions runs `.github/workflows/ci.yml` on every pull request to `main` or `env/dev`, on every push to them, and on demand. `main` is PROD and `env/dev` is SYST TEST, where task branches start and are merged; see [CONTRIBUTING.md](CONTRIBUTING.md#branches).

| Job | What it does | Runs on |
| --- | --- | --- |
| `changes` | looks at which files a pull request changes: with records and documentation alone, `verify` runs on Ubuntu only | Ubuntu 22.04 |
| `verify (<os>)` | `npm ci`, `npm run verify`, then a debug build (`npm run tauri build -- --debug --no-bundle`); on Ubuntu also the explorer and terminal end-to-end checks (`scripts/e2e/explorer.py`, `scripts/e2e/terminal.py --keys` and `--input`, under Xvfb) and their tests; on Windows and macOS the terminal check with `--input` | pull requests and manual runs: Ubuntu 22.04, Windows, macOS; pushes to `main` or `env/dev`: Ubuntu 22.04 only |
| `msrv` | `cargo check` with Rust 1.94, the declared minimum | Ubuntu 22.04 |
| `handoffs` | validates the workflow handoffs added or changed in the run (`scripts/ci/validate_changed_handoffs.py`); also runs the tests of `scripts/ci`, of the workflow tooling and of the change certifier | Ubuntu 22.04 |
| `reviewed-files` | compares the files to merge with the ones that the review of the pull request read (`scripts/ci/check_reviewed_files.py`; [CONTRIBUTING.md](CONTRIBUTING.md#branches)) | pull requests to `env/dev`: Ubuntu 22.04 |
| `sonarqube` | asks SonarQube Cloud about the commit to promote, waiting up to 10 minutes for its analysis: the quality gate is `OK` and every open finding has a reason (`scripts/ci/check_sonarqube.py`; [CONTRIBUTING.md](CONTRIBUTING.md#branches)) | pull requests to `main`: Ubuntu 22.04 |
| `actionlint` | checks the workflow files | Ubuntu 22.04 |
| `perf (linux)` | release build, packages, then `npm run perf:check` on the tar.gz binary under Xvfb (budgets in [docs/PERFORMANCE.md](docs/PERFORMANCE.md); warnings only for now) | pushes to `main` and manual runs: Ubuntu 22.04 |

**Setup.**
- The workflow has read-only permissions and uses no secrets.
- Third-party actions are pinned to commit SHAs, and the actionlint image to its digest.
- npm and cargo downloads are cached.
- Rust 1.100 matches the local toolchain, so lints agree.

**Cost.** Since 2026-12-11 the repository is public, so runs on GitHub's standard runners cost no Actions minutes. Before, a full pull-request run cost about 55 billed minutes, mostly Windows, and the quota ran out until 2027-01-01; while it was out, every CI job was reproduced locally and merges were recorded as owner exceptions. Pushes still run Linux only, to keep runs short.

**Merge rule.** A pull request is merged only after its CI run is green: task pull requests into `env/dev` by squash, promotions `env/dev` → `main` by a merge commit. A promotion is merged only if `check_review.py pending` finds no deferred or unsettled review finding on the commit to merge, and `check_sonarqube.py` passes on it ([CONTRIBUTING.md](CONTRIBUTING.md), Branches). GitHub protects `main` and `env/dev` (pull request required, no force push, no deletion); it also requires the checks `changes`, `actionlint`, `handoffs`, `msrv` and `verify (ubuntu-22.04)`. It does not enforce them on administrators, so nothing stops the owner, who is one, from merging without them: for the owner every check is a working rule. For everyone, green runs on Windows and macOS, of `reviewed-files` and of `sonarqube` are working rules too.

The release workflow also measures each package on its own OS (see [docs/PERFORMANCE.md](docs/PERFORMANCE.md)). To measure locally: `pip install psutil==7.2.2`, a release build, then `npm run perf:check -- -- src-tauri/target/release/semola-code`.

To run CI by hand on a branch, use the Actions tab ("Run workflow"), or `gh workflow run CI --ref <branch>`. Commits that only record workflow files may carry `[skip ci]` in their message, but never the last commit of a pull request nor the message of a squash merge: GitHub would not run the CI there, and the required checks would be missing.

## Workbench

The window follows the VS Code layout:

- **Activity bar** (far left): Explorer, Search and [Outline](#outline), each icon in its theme color (`semola.iconExplorer`, `semola.iconSearch`, `semola.iconOutline`). Clicking the active view hides or shows the side bar; clicking another view switches to it. The gear at the bottom opens the [settings editor](#settings).
- **Side bar**: the content of the selected view.
- **Editor area**: tabs; for now a Welcome tab, which shows what you can do, with its keys, and the data directory, or the open file, plus the Settings tab while it is open.
- **Panel** (bottom): Terminal, Output and [Epoch](#epoch-converter), chosen with the three icons in the column at its left (see [Terminal](#terminal)). Up and Down move between the icons, Enter selects.
- **Status bar**: whether the data directory is portable, the items of the file in the active tab (see [Editor](#editor)), plus buttons to show or hide the side bar and the panel.

The side bar and the panel are resized by dragging the bar between regions. With the keyboard, focus the bar with Tab, then:
- move it with the arrow keys (10 px; 50 px with Shift);
- jump to the smallest or largest size with Home or End.

Double-click a bar to restore the default size. Sizes always leave the editor at least 300 px wide and 150 px high. The app remembers them, see below.

| Shortcut | Windows / Linux | macOS |
| --- | --- | --- |
| Show or hide the side bar | Ctrl+B | Cmd+B |
| Show or hide the panel | Ctrl+J | Cmd+J |
| Show the Explorer | Ctrl+Shift+E | Cmd+Shift+E |
| Show Search | Ctrl+Shift+F | Cmd+Shift+F |
| Open the settings editor | Ctrl+, | Cmd+, |
| Show the terminal, or hide the panel when the terminal has the keyboard | Ctrl+\` | Ctrl+\` |

Show the Explorer and Show Search open their view and never hide the side bar; clicking the view's icon in the activity bar still toggles it.

Every layout change is recorded in the activity log (`layout.toggle`, `layout.resize`, `layout.view`, `layout.panelTab`).

**The layout is remembered for each project**, and for a window without one: which of the side bar and the panel are shown, their sizes, the view of the side bar and the tab of the panel. It comes back when the app starts and when you open that project again; a project seen for the first time takes what is on the screen. A window too small for a size shows less and gives it back when there is room. It is kept in the `state` folder of the data directory, in files that name no folder; without them, or with a damaged one, the layout is the default one. A change is saved a moment after it is made.

**The app comes back as you left it**, whatever project is open:

- **The window** has its size and place again, and is maximized if it was; full screen and minimized are not remembered. If the screen it was on is not connected any more, the window opens in the middle of the main one, or, if another screen is in the same position, moved wholly inside it; it is never larger than the screen. Under Wayland (Linux) an app does not know the place of its window: only the size and maximized come back, and with the system's title bar only maximized. Kept in `window.json` in the data directory.
- **The terminals** come back with their names, order and folders (see [Several terminals](#several-terminals)), and the **epoch converter** with its values. Both are kept in `session.json` in the data directory, in clear: delete the file to forget them.

The regions show placeholders until the features that fill them arrive.

## Commands

Every action of the workbench is a command with an id, as in VS Code (for example `workbench.action.togglePanel`). The shortcuts, the buttons and the command palette all run the same commands, and each run is recorded in the activity log as `command.run {id, source}`.

**Command palette.** Ctrl+Shift+P or F1 (Cmd+Shift+P or F1 on macOS) opens it at the top of the window:
- each row shows the category, the title and the shortcut, if any; commands that cannot run now are not listed (for example Save with no file open);
- type a few letters in order (for example `tog pan`): the best matches come first and the matched letters are highlighted; English titles also match in the Italian interface;
- with nothing typed, the commands used since the app started come first, marked **recently used**;
- Up and Down (wrapping), Page Up and Page Down, Home and End move; Enter runs; Esc or a click outside closes it and gives the focus back.

**Default keys** (each module's `contributions/keymap.json`: `src/app/contributions/workbench/keymap.json` and, for tabs and find, `src/lib/editor/contributions/keymap.json`, in VS Code's format: `key` for Windows and Linux, `linux` where Linux differs, `mac` for macOS):

| Command | Windows / Linux | macOS |
| --- | --- | --- |
| View: Show All Commands | Ctrl+Shift+P, F1 | Cmd+Shift+P, F1 |
| View: Toggle Side Bar | Ctrl+B | Cmd+B |
| View: Toggle Panel | Ctrl+J | Cmd+J |
| View: Show Explorer | Ctrl+Shift+E | Cmd+Shift+E |
| View: Show Search | Ctrl+Shift+F | Cmd+Shift+F |
| File: New Untitled File | Ctrl+N | Cmd+N |
| File: Open File… | Ctrl+O | Cmd+O |
| File: Open Folder… | Ctrl+Shift+O | Cmd+Shift+O |
| File: Close Folder and Open Another… | Ctrl+Shift+W | Cmd+Shift+W |
| File: Save | Ctrl+S | Cmd+S |
| File: Save As… | Ctrl+Shift+S | Cmd+Shift+S |
| Preferences: Open Settings | Ctrl+, | Cmd+, |
| Preferences: Open Settings (JSON) | — | — |
| Preferences: Switch Interface Language (EN / IT) | — | — |
| Developer: Open Logs Folder | — | — |
| Developer: Copy Current Log Path | — | — |
| Developer: Add Log Marker… | — | — |
| View: Close Editor | Ctrl+W | Cmd+W |
| View: Close Other Editors | — | — |
| View: Close All Editors | — | — |
| View: Open Next Editor | Ctrl+PageDown, Ctrl+Tab | Cmd+Alt+Right, Ctrl+Tab |
| View: Open Previous Editor | Ctrl+PageUp, Ctrl+Shift+Tab | Cmd+Alt+Left, Ctrl+Shift+Tab |
| View: Move Editor Left | Ctrl+Shift+PageUp | Cmd+Shift+PageUp |
| View: Move Editor Right | Ctrl+Shift+PageDown | Cmd+Shift+PageDown |
| View: Keep Editor Open | — | — |
| File: Change File Encoding | — | — |
| File: Change End of Line Sequence | — | — |
| Go: Go to Line/Column… | Ctrl+G | Ctrl+G |
| Editor: Change Indentation… | — | — |
| Editor: Indent Using Spaces | — | — |
| Editor: Indent Using Tabs | — | — |
| Editor: Detect Indentation from Content | — | — |
| Editor: Trigger Suggest | Ctrl+Space | Ctrl+Space, Option+Esc |
| Find: Find | Ctrl+F | Cmd+F |
| Find: Replace | Ctrl+H | Cmd+Alt+F |
| Find: Find Next | F3 | Cmd+G |
| Find: Find Previous | Shift+F3 | Cmd+Shift+G |
| Find: Replace Next Match | — | — |
| Find: Replace All | — | — |
| Find: Toggle Match Case | Alt+C | Cmd+Alt+C |
| Find: Toggle Match Whole Word | Alt+W | Cmd+Alt+W |
| Find: Toggle Use Regular Expression | Alt+R | Cmd+Alt+R |
| Find: Toggle Preserve Case | Alt+P | Cmd+Alt+P |
| Find: Toggle Find in Selection | Alt+L | Cmd+Alt+L |
| Find: Close Find Box | — | — |
| Selection: Add Cursor Above | Ctrl+Alt+Up (Linux: Shift+Alt+Up) | Cmd+Alt+Up |
| Selection: Add Cursor Below | Ctrl+Alt+Down (Linux: Shift+Alt+Down) | Cmd+Alt+Down |
| Selection: Add Selection to Next Find Match | Ctrl+D | Cmd+D |
| Selection: Select All Occurrences of Find Match | Ctrl+Shift+L | Cmd+Shift+L |
| File: Add Folder to Workspace… | — | — |
| File: Remove Folder from Workspace | — | — |
| File: Open Workspace… | — | — |
| File: Save Workspace As… | — | — |
| File: Close Workspace | — | — |
| File: New File… | — | — |
| File: New Folder… | — | — |
| View: Refresh Explorer | — | — |
| View: Collapse Folders in Explorer | — | — |

Keys follow the physical key, so they work on other keyboard layouts too. A test keeps every key bound once and clear of the editor's own keys (undo, folding, indentation, line editing), on Windows, Linux and macOS. Changing the keys from a `keybindings.json` is planned (`m2-keybinding-overrides`).

### Look

The layout is inspired by Xcode: a light navigator-like side, rounded tabs, segmented panel tabs, hairline separators and a status bar with a green (portable) or orange (not portable) dot.

**Title bar.** On Linux and Windows the app draws its own title bar, in the colors of the color theme (so a dark theme has a dark bar, and there is no system icon): drag it to move the window, double-click to maximize or restore, and use the minimize, maximize/restore and close buttons at the right; close still asks about unsaved changes. The window's edges resize it. On macOS the system's three buttons stay at the left of the bar. To use the system's title bar instead, set **Title bar** (`window.titleBarStyle`) to **System** (`native`): it applies at the next start (the status bar says so; until then the bar in use stays), because on KDE Wayland a window that is already open cannot get the system's bar back. It has no effect on macOS. Drop-down lists and checkboxes in Settings are drawn in the theme's colors too. Events: `window.titleBar {style, platform}` at start, `window.titleBar {style, next, platform}` when the setting changes, and `window.control {action}`.

**Color themes.** Six families of colors, each with a light and a dark variant, color the whole app and the editor's syntax:

| Family (`ui.theme`) | Style |
| --- | --- |
| `semola-classic` (default) | Xcode-like, the app's original colors |
| `semola` | Google-like: neutral surfaces, one blue accent |
| `github-style` | in the style of GitHub's default themes |
| `solarized-style` | in the style of Solarized: cream and blue-green |
| `modern` | in the style of VS Code's Light and Dark Modern |
| `gruvbox-style` | in the style of Gruvbox: warm and retro |

The palettes are our own values, inspired by those styles; no theme file is copied. In every bundled theme all text meets a 4.5:1 contrast ratio on its background (a test checks it).

- **Color Theme…** (command palette) lists the families; moving through the list shows each one at once, **Enter** keeps it (saved as `ui.theme` in `settings.json`), **Esc** goes back. In **Settings**, Appearance, **Color theme** is a list of the same families.
- **Light or dark** follows the operating system and switches live. To force one, set `ui.colorScheme`: `"system"` (default), `"light"` or `"dark"`; any other value counts as `"system"` and shows the [invalid-settings warning](#settings).

```json
{ "ui.theme": "gruvbox-style", "ui.colorScheme": "dark" }
```

- A family that does not exist, or has no variant for the current light or dark, uses Semola Classic's.

**Your own themes.** Put theme files in the `themes` folder of the data directory (`<data>/themes/*.json`); they are read at start and each time **Color Theme…** or Settings opens, and listed after the bundled families (marked *your theme*). The format is a subset of VS Code's color theme JSON, comments allowed:

```jsonc
{
  "name": "Night Owl Dark",
  "type": "dark", // or "light"
  "family": "night-owl", // optional: else the file name without -light/-dark
  "colors": { "editor.background": "#011627", "editor.foreground": "#d6deeb" },
  "tokenColors": [{ "scope": "comment", "settings": { "foreground": "#7f9f8f" } }],
}
```

- `colors`: VS Code workbench ids for the editor, side bar, tabs, panel and status bar (`editor.background`, `sideBar.background`, `statusBar.foreground`, …), or `semola.<token>` for the app's own tokens; `#RGB`, `#RRGGBB` and translucent `#RGBA`/`#RRGGBBAA` (mixed over the editor background).
- `tokenColors`: TextMate scopes (`comment`, `keyword`, `keyword.control`, `string`, `constant.numeric`, `entity.name.type`, `entity.name.function`, `variable`, `entity.name.tag`, `markup.heading`, …); the most specific scope wins.
- Anything a theme leaves out comes from Semola Classic; other keys are ignored, so many VS Code themes load as they are.
- At most 100 files of 1 MB each; a file that cannot be read is skipped. A light and a dark file with the same family make one family.
- User themes are not checked for contrast; the log counts those below 4.5:1.

**Log events.** `ui.theme {scheme, source, family, theme, fallback}` at each change of the colors shown, `theme.pick {family, outcome}` after Color Theme…, `themes.list` and `theme.users` with counts, `theme.user {file, error}` for a file skipped; never a theme's content.

### Syntax colors

Make your own syntax colors over any color theme: **Syntax Color Palettes…** (command palette), or **Edit palettes…** next to **Syntax color palette** in Settings, opens the **Syntax Colors** tab.

- **Palettes** at the left: **New** (starts from the theme's colors), **Duplicate**, **Import…**; each shows where it applies. A line says when the theme's own colors are in use (the default).
- **Apply to**: **Not applied**, **All themes** (the active palette, `editor.syntaxPalette`, over every color theme) or **Only \<theme\>** (the adjustments of that theme family, used only with it). Choosing one replaces the other. Order, lowest first: the theme's colors, the family's adjustments, the palette for all themes.
- **Colors for**: **All languages**, or one language for its exceptions (e.g. keywords only in Python); an exception never changes another language.
- **Light / Dark**: the app's Color scheme (`ui.colorScheme`). A click switches the whole app and saves the setting, as Settings does; you edit the colors of the variant in use, with one preview of it.
- **Categories**: the ten you need most are shown (comment, keyword, string, number, type, class, function called, function defined, variable, operator); **More categories** opens the other 22, among them member access (`.`, `->`, `::`), primitive types (`int`, `bool`), methods and constants. A color not set shows the inherited one, dimmed (a broader category, else the theme's); ↺ goes back to it. ⚠ marks a color below 4.5:1 against the editor background (a warning, not a block).
- **Click the code**: pointing at a word of the preview names its category; a click opens that category's color (opening More categories when needed). The preview shows a sample of the chosen language (samples for 17 common languages, JavaScript otherwise). Changes are saved after a moment and open files take them at once.
- The **color picker** is drawn by the app: a saturation/brightness square and a hue slider (arrows, Shift for bigger steps), a `#RRGGBB` field and the theme's colors as shortcuts; Enter keeps the color, Esc gives the first one back.
- **Export…** writes the palette to a file you pick (`<id>.semola-palette.json`); **Import…** reads such a file, or the syntax colors of a VS Code color theme (`tokenColors` and `semanticTokenColors`, comments allowed; a scope ending with a language, like `keyword.control.python`, becomes an exception for it), as a new palette, and says how many colors it read and ignored. Files above 1 MB are refused.

Palettes are stored in `<data>/syntax-palettes/<id>.json` (written atomically by the app, at most 100 files of 256 KB). Events: `palettes.list` with counts, `syntax.palette {palette, missing, adjustments, scheme}` when the colors in use change, `palette.write` and `palette.delete {id}`, `palette.file {file, outcome}` for a file not used, `palette.export {id, outcome}` and `palette.import {outcome, source, colors, ignored}` (`source` is `palette-file` or `vscode`); never the colors.

### Language

The interface is in English or Italian. By default it follows the operating system: an Italian system gets Italian, any other language gets English. The **EN / IT** item at the right of the status bar switches the language at once and saves the choice in `settings.json`; the other settings in the file are kept. To set it by hand:

```json
{ "ui.locale": "it" }
```

Values: `"system"` (default), `"en"`, `"it"`; any other value counts as `"system"` and shows the [invalid-settings warning](#settings). The editor's own texts (folding, screen-reader announcements) follow too. Each change is logged as `ui.locale`. Warnings about the data directory still come in English.

Translations live in each module's `contributions/locales/en.json` and `it.json` (the shell's in `src/app/contributions/workbench/locales/`, the editor's and the workspace's in `src/lib/{editor,workspace}/contributions/locales/`). Tests check that every module's files have the same keys and placeholders, that no text is declared twice, and that no component shows text that does not come from them.

## Editor

The editor area hosts a [CodeMirror 6](https://codemirror.net/) editor with one tab per open file.

| Action | Windows / Linux | macOS |
| --- | --- | --- |
| New untitled file | Ctrl+N | Cmd+N |
| Open a file | Ctrl+O | Cmd+O |
| Save | Ctrl+S | Cmd+S |
| Save as | Ctrl+Shift+S | Cmd+Shift+S |
| Go to line and column | Ctrl+G | Ctrl+G |
| Find / Replace | Ctrl+F / Ctrl+H | Cmd+F / Cmd+Alt+F |
| Suggestions on request | Ctrl+Space | Ctrl+Space, Option+Esc |
| Select line | Ctrl+L | Cmd+L |
| Move line up / down | Alt+Up / Alt+Down | Alt+Up / Alt+Down |
| Copy line up / down | Shift+Alt+Up / Down (Linux: Ctrl+Shift+Alt+Up / Down) | Shift+Alt+Up / Down |

The editor has:
- line numbers and active-line highlight (not under a selection, so the selection stays visible);
- undo and redo, with a history per file that survives tab switches;
- bracket matching;
- syntax highlighting for 301 languages (below);
- folding by indentation (the languages' own folding comes later).

**Status bar.** For the file in the active tab, from left to right. Every item except the language is a button:

| Item | Example | Click |
| --- | --- | --- |
| Cursor | `Ln 12, Col 5 (34 selected)` | Go to Line/Column |
| Indentation | `Spaces: 4`, `Tab Size: 4` | Change Indentation |
| Encoding | `UTF-8 with BOM`, `windows-1252` | Change File Encoding |
| Line breaks | `LF`, `CRLF`, `CR` | Change End of Line Sequence (not for read-only files) |
| Language | `Python`, `C++`, `Plain Text` | Change Language Mode; the tooltip says how the language was found |

**Languages.** Each file's language is recognised when it is opened, reopened or reloaded, after Save As to another name, and again at each save from the text just saved (so a new empty file gets its language the first time you save it with text; large files keep theirs). In an untitled file it is recognised while you type. A language you chose, for this session or in `files.associations`, never changes on save. The 869 languages (programming, markup, data and prose) come from [GitHub Linguist](https://github.com/github-linguist/linguist) v9.8.2, MIT licensed. The first step that decides wins (your own choice, below, comes before them all):
1. the exact file name (`Dockerfile`, `Makefile`), then the name ignoring case;
2. the extension, the longest first (`.d.ts` before `.ts`);
3. the `#!` line (`#!/usr/bin/env python3`), alone or to choose among the extension's languages;
4. Linguist's rules on the first 50 KB of the text, for an extension that several languages share: a `.h` with `std::vector` or `class … public:` is C++, one with `@interface` Objective-C, otherwise C;
5. the language you usually choose for this kind of file, from your past corrections (below);
6. still undecided: the most common language, then the one the extension belongs to first;
7. for a file without a useful name: JSON, XML, HTML or YAML by the first characters;
8. otherwise plain text.

All of Linguist's rules (450 Ruby patterns) are translated to JavaScript, none dropped. On Linguist's own 3,518 sample files the result is Linguist's for 97.8% of them; most of the rest are files Linguist settles with a statistical classifier the app does not have.

**Choosing the language.** **Change Language Mode…** (command palette, or a click on the language in the status bar) lists **Auto Detect** and every language by name, searchable by name or extension. After a language, it asks how long to remember it:
- **Only now**: this file while it is open (also after it is reloaded from disk; Save As to another name detects again, except for an untitled file's first save);
- **Always for this file**, or **All .txt files** (the file's extension): saved in the setting `files.associations`, in the workspace file when one is open, otherwise in your `settings.json`. A file's own entry wins over its extension; keys are a full path or a pattern like `*.txt`, values a language id (`"*.txt": "json"`), and you can also edit them by hand.
- **Auto Detect** forgets the choice for this file (the session choice and the file's own entry); if a rule for its extension still applies, the status bar says which.
- Your choice wins over detection everywhere the language is used (highlighting, the outline, the save-format suggestion; completion later). The tooltip says *by your choice*.

**Suggested extension on save.** When you save (Ctrl+S) a file that has no extension, or one that is not its language's, a bar above the editor offers the language's own extension: *Looks like JSON. Rename data to data.json?* The file is saved anyway; nothing is renamed unless you click.
- Only when the language is known for sure: your choice for this session (**Only now**), your past corrections, the `#!` line, the first characters (JSON, XML, HTML, YAML) or Linguist's rules. Never for a language you mapped in `files.associations`, plain text, a known file name (`Makefile`, `Dockerfile`), large or read-only files. Any extension of the language is fine (`.yml` and `.yaml` for YAML).
- **Rename** renames the file in its folder; the tab follows the new name and language (an **Only now** choice is dropped when the new name gives that language). If the name is taken, the app asks before replacing that file.
- **Keep** leaves the name alone and does not ask again for that file until the app closes.
- **Never for this file** stops asking for that file, also after a restart (kept in `save-format.json` in the data directory, up to 500 files). Right after it the bar says so with **Undo**. Later, the command palette's **Suggest Save Format: Turn On Again for This File** (shown when the active file is in the list) and **… for All Files** (asks first, with the number of files) turn it on again.
- **Save As** starts with the suggested name; the name you type always wins.
- The setting `files.suggestSaveFormat` (default `true`, in Settings, section Files) turns every suggestion off.
- Log events: `saveFormat.suggest {language, by, reason}`, `saveFormat.choice {choice}`, `saveFormat.rename {outcome, replace}` (no names or text), and `file.rename` with the path like the other file events.

**Suggestions while typing.** From the second letter of a word the editor offers how to go on, the shortest word first: after a choice, one more letter brings the longer ones, as Tab does with the folders in a shell. **Tab** writes the choice, which completes the word and changes nothing else; the arrows move, Esc closes the list. By itself the list has only words that begin with the letters typed, and it closes when the word is one it knows (`do`, `pass`, a name of the file), so that Tab does what it always does; it comes back if the word goes on. **Enter** always starts a new line, also with the list open.
- What it offers, each entry saying what it is:
  - the **keywords** of the language, for 214 languages (JSON, YAML, TOML and their relatives have their constants, such as `true`); in the script and the style of an HTML or Vue file, those of JavaScript, TypeScript and CSS (a style with `lang="scss"` or `lang="less"` is read as plain text). SQL and the other languages that ignore case follow the capitals you type;
  - the **words of the file**;
  - the **names** that belong to the place: the keys a JSON file already has (once the quote of the key is typed), the tags and attributes an XML file already uses and the tag to close, the tags and attributes of HTML, the properties and values of CSS, Less and Sass, their rules (`@media`) and the variables of the file (`--name`, `@name`, `$name`);
  - the **words learned** from the files whose language you corrected (below), those that usually follow the word before first, as long as nothing is typed or the length is the same.
- **Trigger Suggest** (Ctrl+Space; on macOS also Option+Esc) asks for the list at any moment, also with the words that only contain the letters typed. In plain text, Markdown, JSON5 and JSONiq, in comments and in strings it comes only this way; so it does in the languages without syntax colors, where the editor cannot tell a comment from code.
- After a `#` in a style sheet the list waits as long as the letters may be a color (`#fee`), so that a color never becomes a word; an id such as `#feedback` comes with Trigger Suggest.
- It stays off in [large files](#editor) and in documents that cannot be edited.
- `editor.autocomplete` turns everything off, `editor.learnedSuggestions` only the learned words; both can be set for one language: `{ "[markdown]": { "editor.autocomplete": false } }`.

**Text conversions.** The commands of the category Convert, in the palette and in the menu of the editor (right click, Shift+F10 or the menu key), turn text into another form and back: **Base64 Encode**, **Base64 URL-safe Encode**, **Base64 Decode**, **URL Encode** and **URL Decode**.
- They act on each selection, or on the whole document when nothing is selected. All the results are one change, undone in one step; if one part cannot be converted nothing changes, and the status bar says where the problem is.
- Text becomes UTF-8 bytes with the line endings of the document, as saving would write it. Decoding accepts both Base64 alphabets.
- **When the bytes are not text** (not UTF-8, or with a NUL: an image, for example) the document stays as it is: a question shows the first ones in hexadecimal and offers to open them all as hex in a new tab, or to save them as a file. Before saving, a warning says that nobody checked them; Cancel is the default. They are written exactly as decoded.
- `convert.output` puts the result in place of the text or in a new tab; `convert.base64Padding` writes the final `=`; `convert.base64Strict` refuses Base64 with spaces, line breaks, missing padding or unused bits that are not zero.
- In a [large file](#editor) a selection is needed, and at most 10 MB are converted at a time. The commands are off where the text cannot be changed.
- **Log event**: `convert.run {kind, outcome, ranges}`; never the text.

**Learning from corrections.** When you choose a file's language and remember it (for the file or its extension, not **Only now**) and it differs from what detection says, the app remembers it in `language-learning.json` in the data directory: the language you chose for that kind of file (extension, file name or `#!` interpreter) and the words of the file, with the words that follow them. Similar files are then recognised as that language (shown as *from your past corrections* in the tooltip). The file stays on your computer; the log records only languages and counts, never words.
- The setting `languages.learning` (default `true`) turns it off: corrections are neither used nor recorded, and those remembered stay.
- **Clear Language Detection Corrections…** (command palette) lists the languages with their number of corrections, plus **All languages**, and asks before clearing.
- The same memory is ready for completion and auto-correction in the language, which come later, each with its own on/off setting.

**Highlighting.** The editor colors the file in the active tab as its language: 301 of the registry's languages, those Linguist links to a CodeMirror mode. The common ones (C and C++, Java, JavaScript, TypeScript, JSX/TSX, JSON, Python, HTML and templates that embed it, CSS, Less, SCSS, Sass, XML, Markdown, Rust, SQL, PHP, YAML, Go, Vue, WebAssembly) use CodeMirror's own parsers; the others use its stream modes. Each language is loaded the first time a file of that language is shown, so starting the app costs nothing more.
- Plain text: languages without a CodeMirror mode, nine whose mode has no CodeMirror 6 version (Haml, Slim, Smarty, Latte, Mustache, Twig, Closure Templates, reStructuredText, Literate Haskell), and large files (above the large-file threshold).
- Colors come from the color theme (see [Look](#look)); each theme has its own syntax colors.
- After Save As to another extension the colors follow the new language.

**Log events.** `highlight.load {language, mode, ms, outcome}` the first time a CodeMirror mode is loaded (`loaded` or `failed`; no path or text), `doc.language {id, by}` for every detection, at a save only when the language or the step changes (the language and the step that decided, no path or text), `language.learning {action, language, corrections}` and `language.pick {id, scope, by}` (the language chosen, `now`, `file`, `extension` or `auto`, and how it was found before; no path or text).

- The selected count is in characters, over every selection, with a line break counting as one.
- Each click is logged as `command.run {id, source: "statusBar"}`.
- Other features add their own items through a small API, `src/lib/statusbar/items.ts`: register an item with a side, an order, a text, a tooltip and an optional command, then update it or remove it.

**Go to Line/Column** (Ctrl+G, or a click on the cursor item):
- type `42`, or `42:7` (also `42,7`) for a column;
- a line past the end goes to the last line, a column past the end to the line's end;
- anything else shows a message and keeps the box open; Esc closes it.

**Find and replace.** Ctrl/Cmd+F opens a box at the top right of the editor; Ctrl+H (Cmd+Alt+F on macOS) opens it with the Replace row. The chevron at its left shows or hides Replace.
- The selected text fills Find. A selection over several lines (or several selections) turns on **Find in Selection** and searches only there; the searched area is tinted and follows edits.
- While you type, the first match after the cursor is selected. Every visible match is highlighted, the current one more strongly, and the count reads `3 of 12` (`? of 12` when the selection is not on a match, `No results`, or `10000+` past 10 000).
- Options, each with a button and a key (Cmd+Alt on macOS): **Aa** match case (Alt+C), **ab** whole word (Alt+W), **.\*** regular expression (Alt+R), **AB** preserve case (Alt+P), **≡** find in selection (Alt+L).
- Enter and Shift+Enter in Find, or F3 and Shift+F3 anywhere (Cmd+G, Cmd+Shift+G on macOS), go to the next and previous match, wrapping around. Esc closes the box and returns to the editor.
- In Replace, Enter replaces the current match and selects the next; Ctrl+Alt+Enter (Cmd+Alt+Enter) or the Replace All button replaces every match, past the 10 000 counted too, as a single undo step.
- **Regular expressions** use JavaScript syntax. In the replacement, `$1`…`$9` insert groups, `$&` the whole match, `$$` a dollar, `\n` and `\t` a line break and a tab. An invalid expression shows the browser's reason under the field.
- **Preserve case** adapts the replacement to each match: all upper case (`NAME` → `KEY`), all lower case, or capitalised (`Name` → `Key`); a mixed-case match keeps the replacement as typed. Words joined by `-` or `_` are adapted one by one when both sides have as many parts (`User_name` → `User_login`).
- Read-only files can be searched but not replaced.

**Multi-cursor.** Every cursor types, deletes and pastes at once; Esc goes back to one cursor.
- Alt+Click adds a cursor (Option+Click on macOS); Shift+Alt+drag selects a column.
- Add Cursor Above/Below: Ctrl+Alt+Up/Down on Windows, Shift+Alt+Up/Down on Linux, Cmd+Alt+Up/Down on macOS. Ctrl+Shift+Up/Down still extend the selection by lines.
- Ctrl/Cmd+D selects the word at the cursor, then adds its next occurrence each time (whole word, wrapping).
- Ctrl/Cmd+Shift+L selects every occurrence of the selection, or of the word at the cursor (case-sensitive).

**Indentation.**
- Detected when a file opens:
  - tabs when more lines start with a tab than with spaces;
  - otherwise spaces, with the step that most often separates consecutive lines (1 to 8; on ties 4, then 2, then 8);
  - 4 spaces when no line is indented.
- Change Indentation offers Indent Using Spaces and Indent Using Tabs, each asking for the size (1–8), and Detect Indentation from Content.
- The setting belongs to the file and stays across tab switches. It sets what Tab and Enter insert and how wide a tab is shown.
- It changes no text and does not mark the file as modified. Converting existing indentation is not available.

**Tabs.**
- Each open file has its own tab; the full path is in its tooltip. Opening a file that is already open goes to its tab. New tabs open to the right of the active one.
- Switching tabs keeps each file's text, selection, scroll position and undo history.
- A dot (●) marks unsaved changes; it turns into × on hover. The active tab always shows ×, other tabs on hover.
- Close a tab with its ×, a middle click, Delete on the focused tab or Ctrl/Cmd+W. A file with unsaved changes asks **Save / Don't Save / Cancel**; if saving fails, the tab stays open. Close Others and Close All ask for each such file and stop at the first Cancel.
- Reorder tabs by dragging them (Esc cancels), with Ctrl/Cmd+Shift+PageUp/PageDown, or from the tab menu.
- The tab menu (right click, Shift+F10 or the Menu key): Close, Close Others, Close All, Move Left, Move Right, and Keep Open for a preview tab.
- Ctrl+Tab and Ctrl+PageDown go to the next tab, in strip order (not by recent use); Ctrl+Shift+Tab and Ctrl+PageUp to the previous one. In the tab strip, Left/Right/Home/End move the focus and Enter or Space opens the tab.
- A **preview tab** (name in italics) is replaced by the next preview instead of adding a tab, until you edit it, save it, double-click it or choose Keep Open. A single click in the [explorer](#explorer-and-workspaces) opens one.
- Settings is a tab like the others. Welcome shows when no tab is open.

**Untitled files.** **New Untitled File** (Ctrl+N, Cmd+N on macOS; also the **+** after the last tab and **New File** in Welcome) opens a tab named `Untitled-1`, `Untitled-2` and so on, to type in before choosing a file. In the terminal Ctrl+N stays with the shell.
- **Language:** detected from the text shortly after you stop typing (the `#!` line, or JSON, XML, HTML and YAML by the first characters). It stays while the text is incomplete, changes when the text clearly is another language, and goes back to plain text when you empty the tab. A language you choose is never changed.
- **Saving** (Ctrl+S, Save As or Save with Encoding) always asks for the file, and proposes the language's extension: `Untitled-1.json`. What you type while the dialog is open is saved too. If you cancel, or the file cannot be written, the tab stays as it was. After that it is a file like the others, with its undo history.
- **Closing** a tab with text asks Save / Don't Save / Cancel; an empty one closes at once. The question on closing the window counts untitled files too.
- Until you save, the text is in no file, and untitled tabs do not come back after a restart. As for every file, what you type is in the local [activity log](#activity-log), under the tab's name.
- New files are UTF-8 with LF line breaks; both can be changed in the status bar.

**Files.**
- Every [WHATWG encoding](https://encoding.spec.whatwg.org/) except `replacement` and `x-user-defined` (38 in all), through [`encoding_rs`](https://crates.io/crates/encoding_rs).
- **Detection on open**, in this order:
  1. a byte-order mark: UTF-8, UTF-16 LE or UTF-16 BE;
  2. UTF-16 without BOM, when most bytes of one parity are zero and the file decodes cleanly;
  3. other zero bytes in the first 8 KB: a binary file;
  4. valid UTF-8, plain ASCII included;
  5. otherwise [`chardetng`](https://crates.io/crates/chardetng) guesses, for example windows-1252 or Shift_JIS.
- **Saving** uses the file's own encoding, BOM and line breaks, so opening and saving without changes leaves its bytes as they were.
  - When a character cannot be represented in that encoding, nothing is written, and the message names the character and its line and column. Use Save with Encoding to choose another encoding.
- **Line breaks**: LF, CRLF and CR are recognised. In a file with mixed line breaks the most frequent wins, and saving writes it everywhere. The editor itself always works with LF.
- **File: Change File Encoding** asks what to do, then which encoding. Encodings are listed with a description (common ones first), searchable, with the current one marked.
  - **Reopen with Encoding** reads the file again in the chosen encoding. Unsaved changes ask Save / Don't Save / Cancel first, and the undo history starts again.
  - **Save with Encoding** writes the file in the chosen encoding; UTF-8 can be saved with or without a BOM. Later saves keep that encoding.
- **File: Change End of Line Sequence** (LF, CRLF or CR) marks the file as modified; the next save writes the new line breaks.
- **Binary files** open read-only, with a notice: the text can be selected and copied, but not edited or saved. Reopen with Encoding can still show them as text.
- **Large files.** Above `files.largeFileThresholdMB` (20 MB by default) a file opens in **large-file mode**; above `files.maxFileSizeMB` (256 MB) it is not opened, and the message gives its size, the limit and the setting to change. Both settings apply to the next file opened.
  - The file is read in 4 MB chunks without blocking the window: a banner shows the size, and while loading a percentage and a progress bar, with the editor read-only. When the last chunk is in, the whole text appears and can be edited and saved.
  - Plain mode: no folding, no bracket matching, and the indentation is detected from the first 1 MB. Find counts matches after a 300 ms pause.
  - Saving writes in chunks too, atomically and in the file's encoding, BOM and line breaks.
  - Memory: about 450 MB for a 100 MB file, on top of the app's own. On the owner's PC a 100 MB file opens in about 2 s (`docs/PERFORMANCE.md`).
- Saving is atomic: the new text goes to a temporary file that then replaces the old one, and the file's permissions are kept.

**Access and safety.**
- The Open and Save dialogs are opened by the Rust side. The app reads and writes only the files picked there during the session, the folders in the explorer (added from a dialog, a workspace file you open, the command line or the last project), plus its data directory. The file that names the last project (`recent.json`) is written and read by the Rust side alone, unless you pick it yourself in a dialog. A workspace file is opened only if you chose it: in its dialog, on the command line, or as the last project. The web view has no file-system or dialog permission, and cannot leave the app: no other site, window or download opens in it ([what the page may do](SECURITY.md#what-the-page-may-do)).
- Closing the window with unsaved changes asks first (Discard / Cancel); the message names the file, or says how many files have unsaved changes. Saving from that question is not available yet.

**Dialogs on Linux.** The Open, Save and folder dialogs go through the desktop portal (`xdg-desktop-portal`), so KDE shows its own dialogs and GNOME its own. Without a portal they fall back to `zenity`. The two questions (save a tab's changes, discard on window close) are shown by `zenity`, which is **recommended**: install it with the system's package manager (for example `sudo dnf install zenity`, `sudo apt install zenity`, `sudo zypper install zenity`, `sudo pacman -S zenity`). Without it:
- the first time a question is needed, the app offers to install it: it shows the command for your distribution (read from `/etc/os-release`) with **Copy command**, **Check again** (when zenity is found, the system's questions are used from then on, without a restart) and **No**. The app runs no command itself.
- **No** sets `zenity.prompt` to `declined` in your settings and records it in the log; Esc or a click outside means "not now", and the offer comes back at the next question.
- the questions are then shown inside the app, with the same texts and buttons.
- to change your mind, set **Install zenity for the system's questions** (`zenity.prompt`) back to **Ask** in Settings.

Windows and macOS always show their own questions, so nothing is offered there.

**Log events.**
- `file.new {source}` (New Untitled File: `keyboard`, `palette` or `button`), `file.dialog`, `file.open`, `file.save`, `file.reopen`, `editor.indentation`, `tab.close {choice}` (when the save question was asked) and `app.closeGuard` (`{question: "inApp"}` when the question is asked inside the app).
- At start `dialog.backend {fileChooser, questions}` (`questions`: `native`, `zenity` or `inApp`), and a warning `dialog.zenityMissing` on Linux without zenity; `dialog.zenityPrompt {choice}` for each answer to the install offer (`copied`, `checked`, `installed`, `declined`, `later`).
- Large files: `file.open {mode: "large"}` or `{tooLarge: true, size, limit}`, `file.load {ms, bytes, chunks, lines, maxStallMs, encoding}` when the last chunk is in, `file.save {mode: "large", chunks}`, and every 5 s with typing `editor.inputLatency {samples, maxMs, p95Ms}` (key press to the next painted frame). Only the first 1 MB of a large file's text goes to the log.
- `find.search {length, caseSensitive, wholeWord, regexp, inSelection, count, capped}` after a pause in typing (the length, not the text) and `find.replace {all, count}`. The text typed in Find and Replace goes through the content API, like any typed text.
- `file.open` and `file.save` record the encoding, BOM and line breaks. `file.open` also records whether the encoding was forced, whether the line breaks were mixed and whether some bytes could not be decoded.
- The file text on open and save, and what is typed (batched after 1 s), go through the content API, with the same redaction and 1 MB cap as every log entry.

## Explorer and workspaces

The **Explorer** view of the side bar (Ctrl/Cmd+Shift+E) shows the folders of the workspace, as in VS Code. With none, it offers **Open Folder…**, **Open File…**, **New File** and **All Commands…**; Add Folder and Open Workspace are in the command palette, and Add Folder is the **+** in the header too.

- **Open Folder…** (Ctrl/Cmd+Shift+O) puts a folder in the place of the open project; cancelled, nothing changes. **Close Folder and Open Another…** (Ctrl/Cmd+Shift+W) closes the project first: cancelled, nothing is open. The open files stay in their tabs either way.
- **The last project opens again** when the app starts, with its folders or its workspace file. A folder, a workspace or a file named on the command line comes first, and a project you closed stays closed. A folder that only got another name on the disk opens under it (not one that a workspace file lists: the file is yours to change). One that no longer exists is dimmed; when nothing is left, the explorer says why, and the project comes back at the next start if its folder does. If a folder leads elsewhere now (a link took its place), or the workspace file lists one you have not opened with it, nothing opens by itself and the explorer asks you to open the project again. If its drive does not answer within 2 seconds, the app starts without it and shows it when it comes. The setting `workbench.reopenLastWorkspace` (default `true`, in Settings, section Files and explorer) turns it off. Open files and unsaved texts are not reopened yet (`m2-session-restore`).

- **With no folder open** it shows what you can do and the key for it: open a folder or a file, make a new file, list all the commands. Welcome, in the editor area, shows the same.
- **Folders.** Add Folder to Workspace… (the **+** in the header) adds a folder; several folders make a multi-root workspace. A single folder opens expanded. The header also has **Refresh**, which also shows a workspace folder renamed on the disk under its new name (if it is still in the same place, and no workspace file lists it), and **Collapse All**, and shows the workspace's name (its file name, or Untitled).
- **The tree.** Folders come first, then files, case-insensitive; a folder is listed when first expanded. Every file is shown, hidden ones included (names starting with `.`, and the hidden attribute on Windows); the setting `explorer.showHiddenFiles` hides them. Only `.DS_Store`, which the macOS Finder leaves in folders, is never shown. Only the rows in view are drawn, so a folder with thousands of entries stays smooth.
- **Icons and colors.** Each entry has an icon for its type: letters for a language (`Py`, `TS`), a shape for the rest (images, archives, settings, locks…), and a mark on known folders (`src`, `tests`, `docs`, `.git`…). The type comes from the name and from `files.associations`; no file is opened for it. The icon and the name take their color from the syntax palette, else from the theme, adjusted where needed so that it can be read. The setting `explorer.colorNames` (default `true`, in Settings, section Files and explorer) turns the color of the names off. The tabs of the editor show the same icons.
- **Opening files.** A click opens a file in a **preview tab** and a double click keeps it open, like Enter; a click on a folder expands or collapses it. The active tab's file is selected in the tree when its folder is listed.
- **Links.** A symbolic link inside the workspace folders opens like its target. One that leads outside them, or to nothing, is dimmed with a tooltip and never opened. A folder that no longer exists stays dimmed too.
- **Keyboard** (an accessible tree): Up and Down, Right (expand, then first child), Left (collapse, then parent), Home and End, Enter (open and keep), Space (preview), and typing a name's first letters.
- **Context menu** (right click, Shift+F10 or the Menu key) on a folder: New File…, New Folder…, Refresh; on a workspace folder also **Remove Folder from Workspace**.
- **New File and New Folder** (the header's buttons, a folder's context menu, or the palette) open a row under the folder where you type the name: the selected folder, the selected file's folder, or the only workspace folder. Enter creates, Esc or clicking elsewhere cancels. Any name works, also `.env.local`, `Makefile`, `a.b.c.yaml`; `x/y` creates the missing folder `x` too. A new file opens in a tab.
  - An existing file or folder is never replaced: the row stays open with "already exists".
  - Names that cannot work are refused while you type (empty, `.` or `..`, a leading `/`, control characters, more than 255 bytes).
  - Names Windows does not allow (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`COM9`, `LPT1`–`LPT9`, also with an extension; a name ending with a dot or space; `\ < > : " | ? *`) are refused on Windows; on Linux and macOS they are created with a warning that the file will not be usable on Windows.
  - Entries are created only inside the workspace folders, also through links.

**Changes made outside the app** are followed at once: the workspace folders and the open files (also those outside the folders) are watched.

- The explorer lists a changed folder again.
- An open file with no unsaved changes is read again; the cursor stays on its line and column when the line still exists. Your own saves change nothing.
- A file with unsaved changes gets a bar above the editor, its buttons together at the right: **Reload** (the main action) reads the disk and drops your changes; **Keep mine** keeps them, and the next save writes over the disk. A large file is never read again by itself: the bar offers Reload.
- A deleted or renamed file's tab stays with its text and the name struck through (its tooltip adds "(deleted)"); the bar says so, with **Dismiss**. Saving creates the file again.
- The setting `files.watcherExclude` lists folder names that are not watched (default `.git`, `node_modules`, `target`). Where the system cannot watch a folder (for example, the Linux watch limit), it is checked every 2 seconds instead.

**Workspace files** (`.semola-workspace`, JSON with comments allowed, like VS Code's `.code-workspace`):

```json
{
  "folders": [{ "path": "app" }, { "path": "../docs", "name": "Docs" }],
  "settings": { "explorer.showHiddenFiles": false }
}
```

- **Open Workspace…** replaces the folders with the file's; **Save Workspace As…** writes the current folders to a new file; **Close Workspace** empties the explorer. Tabs stay open.
- Paths are written relative to the file when they can be. Keys the app does not know are kept.
- While a workspace file is open, adding or removing a folder saves it at once. A folder listed in the file that does not exist now is kept in it, dimmed in the explorer.
- `settings` is the [workspace level](#settings) of the settings. Saving the open workspace file in the editor applies it again. If you wrote a folder in it by hand, and it exists, the app asks you to choose the file again with Open Workspace…. A file changed by you or by another program, that the app has not read, is never saved over. Adding the folder with Add Folder instead needs no such step.

**Log events.** `app.args {files, folders, workspace}`, `explorer.root {action, path, source}`, `explorer.list {path, entries, skipped, ms}`, `explorer.open {preview, outcome}`, `explorer.create {path, kind, outcome, folders, warnings, code}`, `workspace.open {path, folders, missing, settings, source}`, `workspace.save {folders}`, `workspace.close`, `workspace.reopen {outcome, file, folders, missing}`, `state.read {outcome}`, `state.write {section}`, `layout.restore {outcome}` (these four without paths), `watch.set {roots, files, ignored, polled, exclude}`, `watch.change {created, modified, removed, rescan}`, `watch.fallback {path, error}`, `doc.reload {reason, outcome}`, `doc.externalChange {dirty, large, choice}` and `doc.deleted {dirty}`.

## Outline

The **Outline** view shows the structure of the file in the active tab. Open it from its icon in the activity bar, the third under Explorer and Search (a list with indented lines), or with **Focus on Outline View**. It fills the side bar: a title with **Collapse All**, the filter and the tree.

| Languages | What the outline shows |
| --- | --- |
| JSON (also JSON5, JSON-LD, Jupyter notebooks, OpenAPI JSON…) | keys, with `{n}` for objects, `[n]` for arrays and the value for the rest; array items by index |
| XML (also SVG, XSLT, property lists, Maven POM, Ant…) | elements, with the value of `id` or `name`; their attributes as `@name` nodes; namespaces as written |
| HTML (also Vue, Svelte, ASP.NET, JSP, EJS, ERB…) | elements as `tag#id.class` |
| YAML (also OpenAPI YAML, RAML, Salt…) | keys, lists and values like JSON; one node per document when a file has several (`---`) |
| Markdown (also MDX, R Markdown) | headings, nested by level |
| TOML | tables, arrays of tables (`[[name]]`), dotted keys and keys |
| INI, properties (also EditorConfig, git config…) | sections and keys |

- **A click** selects the node in the editor, with the cursor at its start, and scrolls to it. **Enter** does the same and moves the keyboard to the editor; **Space** keeps it in the outline. The tree has the explorer's keys: Up and Down, Right and Left, Home and End, and typing a label's first letters.
- **Follow cursor:** the node at the cursor is highlighted, its parents are expanded and it is scrolled into view. The setting `outline.followCursor` (default on) or the command **Toggle Follow Cursor** turns it off.
- **Filter:** the field at the top keeps the nodes whose label or value contains the text, with their parents; Escape clears it. **Collapse All** is in the header.
- The outline is built 300 ms after the last change, only while the Outline view is shown. Large files (see [Editor](#editor)) have none; past 20000 nodes the outline is cut and says so.
- **Commands** (category Outline in the palette): **Focus on Outline View** (shows the view, also with the side bar hidden, and moves the keyboard to the tree), **Collapse All**, **Toggle Follow Cursor**.

**Log events.** `outline.build {language, family, nodes, ms, truncated}` (when the size or the file changes) and `outline.jump {kind}`; never the labels or the text.

## Epoch converter

The **Epoch** tab of the bottom panel (the clock, third icon in the panel's column, or **Epoch: Open Converter** in the palette) converts times since 1970-01-01T00:00:00Z.

- **Time zone** at the top: UTC first, then the zones the system knows; the computer's zone is chosen at the start. Where the system gives no list, only UTC and the computer's zone are offered.
- **Epoch → date.** Type a whole number, with a sign if needed; spaces, `_`, commas or dots between groups of three digits are allowed. With **Auto** the unit comes from the number of digits (up to 11 seconds, 12–14 milliseconds, 15–17 microseconds, 18 or more nanoseconds) and is shown under the field; the drop-down next to it chooses it. The tab gives ISO 8601 in UTC and in the zone, an RFC 2822-like date in the zone, the time relative to now and the value in the four units (seconds and milliseconds rounded down). All the arithmetic is in whole nanoseconds, so 19-digit values and negative values are exact; values beyond about ±275,000 years get only the units.
- **Date → epoch.** Type `YYYY-MM-DD HH:MM`, with seconds and up to nine decimals if needed (`T` may replace the space). The date is read in the zone, unless it ends with `Z` or an offset such as `+01:00`. A time the clocks skipped (spring forward) is moved forward by the gap; one they repeated (fall back) is taken the first time; the tab says which.
- **Now**: the current time in the four units, every second while the tab is shown; **Pause** stops it.
- Each value has a copy button; the status bar says what was copied.
- The fields, the unit and the zone stay when the panel closes, and come back at the next start. The computer's own zone is followed, not remembered; the pause and a text longer than 200 characters are not remembered.
- **Log events**: `epoch.open` and `epoch.convert {direction, unit}`; never the values.

## Terminal

The **Terminal** view of the bottom panel runs this system's default shell, as in VS Code. Several terminals can be open, each in its tab ([below](#several-terminals)).

- **Shell.** On macOS and Linux, `$SHELL` as a login shell (`/bin/sh` when it is not set); on Windows, PowerShell 7 (`pwsh`), else Windows PowerShell, else `cmd`. It starts in the workspace folder that holds the active file, else the first workspace folder, else your home folder.
- **When it starts.** The first time the panel shows the Terminal view, after the window is drawn and the files and folders named on the command line are open; nothing about it is loaded before. Hiding the panel or switching to Output keeps it running.
- **When the shell ends** (`exit`, or **Kill the Active Terminal**), a line says so with its exit code; the next key starts a new shell in the same folder.
- **Keys.** Everything goes to the shell (Ctrl+C stops the running command), except:
  - copy: Ctrl+Shift+C (Cmd+C on macOS) with a selection;
  - paste: Ctrl+Shift+V (Cmd+V on macOS);
  - find in the terminal: Ctrl+F (Cmd+F on macOS);
  - the command palette, Quick Open, Show or hide the panel, Ctrl+\` and Ctrl+Shift+\` stay the app's; on macOS every Cmd shortcut does;
  - Ctrl+Shift+W and Ctrl+Shift+O do nothing in the terminal, its find bar and its tabs on Linux and Windows, so that the key that closes a tab in other terminals does not close the project;
  - Ctrl+PageDown and Ctrl+PageUp, Ctrl+Tab and Ctrl+Shift+Tab (Cmd+Alt+Right and Cmd+Alt+Left on macOS), the keys that change file in the editor, go to the next and previous terminal.
- **Find bar:** Enter for the next match, Shift+Enter for the previous, Escape to close.
- **Links** (`http://` and `https://` only) open in the browser on click.
- **Colors** follow the theme and the syntax palette, see [below](#colors-of-the-terminal). Text and emoji widths follow Unicode 11.
- **Commands** (category Terminal in the palette): **Toggle Terminal** (Ctrl+\`), **New Terminal** (Ctrl+Shift+\`), **Close Terminal Tab**, **Rename Terminal…**, **Focus Next Terminal**, **Focus Previous Terminal**, **Clear**, **Kill the Active Terminal**, **Find**.

### Several terminals

The tabs are in the panel's header and work like the file tabs, except that they cannot be dragged.

- **Open:** the **+** after the last tab, or Ctrl+Shift+\` (also from inside a terminal). When the workspace has several folders it asks in which one, the active file's first; Escape opens nothing.
- **Change:** click a tab. The others keep running, with their text and scroll position. With many tabs, the mouse wheel scrolls them.
- **Close:** the **×**, a middle click, Delete on the focused tab, or the tab's menu (right click, Shift+F10 or the Menu key). It ends that shell **without asking, also when a command is running**. Closing the last terminal hides the panel; showing it again opens a new one.
- **Rename:** F2 on the focused tab, a double click, or the menu. Enter confirms, Escape keeps the old name, an empty name goes back to "Terminal 1". The name comes back at the next start.
- **At the next start** the tabs come back (20 at most), with their names and in their folders; the one you were using is shown. Each has a new shell, which starts when you show its tab: the text on the screen and the programs that were running are lost. Where that folder is not of the open project, the shell starts in the one a new terminal gets, and the folder stays remembered.
- A terminal whose shell has ended keeps its tab, dimmed, until a key starts a new shell or you close it. **Kill the Active Terminal** ends the shell and keeps the tab.
- Terminals are not side by side, and are not restored after a restart. Shell profiles are planned (TM-02, M2).

### Colors of the terminal

The terminal uses the colors of the theme and of the syntax palette you chose, and follows a change of either at once, also for the text already there.
- **Programs that use colors** (the prompt, `ls`, `git`): their red, yellow, green, cyan, blue and magenta are the syntax colors nearest in hue, so a green line of `git diff` is the palette's green and never another color. Where the palette and the theme have no such hue, VS Code's color is used. A color too close to the background is made readable.
- **Text without colors** is colored by the app:
  - the command while you type it: its name, options, strings, variables, numbers, paths, links, operators and comments;
  - the output: links, quoted strings, paths (also Windows ones) with their line numbers and numbers, with errors in red, warnings in yellow and successes in green.
- A command is recognized by the prompt before it. With an empty prompt, or one that changes its own text while you type, the line gets the colors of output.
- The app goes by the shape of the text, not its meaning, so now and then it colors a word that has nothing to do with it. Text that a program colored, also only in the background, or dimmed keeps its look.
- Only the look changes: what you copy or search, and what the shell gets, is the same. Full-screen programs (`vim`, `less`) and lines over 2000 characters are left as they are.
- The setting `terminal.colorText` (default `true`, in Settings, section Editor) turns the app's own coloring off and on at once. The colors of programs keep following the palette.

### Terminal log events

`terminal.spawn {id, shell, args, cwd: root|home, cols, rows}`, `terminal.open` and `terminal.restart {id, cwd}`, `terminal.exit {id, code}`, `terminal.kill`, `terminal.link {host}` (or `{refused: true}`), `terminal.viewError`, `terminal.new {source, count}`, `terminal.close {count}` and `terminal.rename` (never a name or a folder), and `terminal.colorError` if the coloring cannot start. What is typed and shown goes to `logs/terminal/` (see [Activity log](#activity-log)).

## Portable builds

Each version tag (`v*`) builds portable packages on GitHub Actions and attaches them to a
**draft** pre-release; the maintainer publishes it by hand. Nothing is installed: unpack the
package anywhere you can write, such as a folder in your home directory or a USB stick, and
start the program.

| Package | Contents | Start |
| --- | --- | --- |
| `semola-code-<version>-windows-x64.zip` | `Semola Code\semola-code.exe` and `Semola Code\data\` | Extract all, then double-click `semola-code.exe` |
| `semola-code-<version>-macos-universal.zip` | `Semola Code.app` (Apple Silicon and Intel) and `semola-code-data/` | Unzip, then open `Semola Code.app` (see below) |
| `semola-code-<version>-linux-x86_64.AppImage` | the whole app in one file | Make it executable if needed (`chmod +x`), then run it |
| `semola-code-<version>-linux-x86_64.tar.gz` | `semola-code/semola-code` and `semola-code/data/` | `tar -xzf`, then run `semola-code/semola-code` |
| `SHA256SUMS.txt` | SHA-256 of every package | `sha256sum -c SHA256SUMS.txt` (Linux), `shasum -a 256 -c SHA256SUMS.txt` (macOS), `Get-FileHash` (Windows) |

Keep the data folder next to the program: settings and logs go there (see
[Portable data directory](#portable-data-directory)). To move or copy Semola Code, move or copy
the whole folder.

**Requirements.**
- Windows 10 or 11, x64, with the Microsoft Edge WebView2 runtime. Windows 11 includes it; the
  bare exe was checked on a clean Windows 11 Pro 26H2. Windows 10 is not tested yet, and a build
  with the runtime bundled is not offered yet.
- macOS on Apple Silicon or Intel.
- Linux x86_64 with glibc 2.35 or newer (Ubuntu 22.04 or later, recent Fedora). The tar.gz build
  also needs WebKitGTK 4.1 and GTK 3 from the system; the AppImage brings its own.

**Unsigned builds.** The packages are not code-signed yet, so each OS warns on first start:
- Windows SmartScreen shows "Windows protected your PC": choose **More info**, then **Run anyway**.
- macOS refuses to open an app from an unidentified developer and keeps it in quarantine, which
  can also block the data folder. After unzipping, run once:
  `xattr -dr com.apple.quarantine "Semola Code.app"`.
  The macOS build is checked only by an automatic launch on GitHub's macOS runner.
- File managers such as Dolphin ask before launching an executable file: choose **Launch**.

How the packages are made: `.github/workflows/release.yml` builds each OS on its own runner
(Linux on Ubuntu 22.04, for the glibc floor), assembles the layouts with
`scripts/release/package.py`, starts every package once with `scripts/release/smoke.py` (the
app must log `app.start` and `ui.ready`), and on a tag creates the draft release with
`SHA256SUMS.txt`. Pull requests that change these files run the same build and launch check,
without a release.

## Portable data directory

Semola Code keeps its settings in a data directory, chosen at startup. The first usable option wins:

1. `--data-dir <path>` (or `--data-dir=<path>`) on the command line; a relative path is relative to the working directory.
2. The `SEMOLA_DATA_DIR` environment variable.
3. The portable directory beside the application:
   - `data/` next to the executable on Windows and Linux;
   - `data/` next to the `.AppImage` file when running an AppImage;
   - `semola-code-data/` next to `Semola Code.app` on macOS.
4. Otherwise the OS config directory: `%APPDATA%\SemolaCode`, `~/Library/Application Support/SemolaCode` or `$XDG_CONFIG_HOME/semola-code` (default `~/.config/semola-code`). This is **not portable**, and the app says so.

"Usable" means the directory exists or can be created, and Semola Code can write in it. If the path given by option 1 or 2 is not usable, the app falls through to the next option and shows a warning naming the rejected path. The chosen directory is shown in the window and printed at startup (`semola: data dir <path> (portable)`).

Settings are stored in `settings.json` inside that directory and written atomically (temporary file, then rename), so a crash never leaves a half-written file.

On macOS, a downloaded app is quarantined, and that can block the data directory beside it. Run `xattr -dr com.apple.quarantine "Semola Code.app"` once.

During development (`npm run tauri dev`) the executable lives in `src-tauri/target/debug/`, so the data directory is `src-tauri/target/debug/data/`. It is ignored by git.

## Settings

Settings are stored in `settings.json` in the data directory, as one flat JSON object. A key that is not there uses its default. The modules' `contributions/settings.json` files (`src/app/contributions/workbench/settings.json`, and `src/lib/explorer/contributions/settings.json` for `explorer.showHiddenFiles`) are the single source of every setting's type, allowed values, default, level and description.

| Key | Values | Default | Takes effect |
| --- | --- | --- | --- |
| `ui.colorScheme` | `system`, `light`, `dark` | `system` | at once |
| `ui.theme` | a theme family id | `semola-classic` | at once |
| `editor.syntaxPalette` | a palette id, or empty for the theme's colors | empty | at once |
| `window.titleBarStyle` | `custom`, `native` | `custom` | next start |
| `ui.locale` | `system`, `en`, `it` | `system` | at once |
| `log.captureContent` | `true`, `false` | `true` | at the next start |
| `log.level` | `error`, `warn`, `info`, `debug`, `trace` | `info` | at the next start |
| `files.largeFileThresholdMB` | 1–2048 | `20` | at the next file opened |
| `files.maxFileSizeMB` | 1–2048 | `256` | at the next file opened |
| `workbench.reopenLastWorkspace` | `true`, `false` | `true` | at the next start |
| `explorer.showHiddenFiles` | `true`, `false` | `true` | at once |
| `zenity.prompt` | `ask`, `declined` | `ask` | at the next question (Linux without zenity) |
| `languages.learning` | `true`, `false` | `true` | at the next file opened |
| `editor.autocomplete` | `true`, `false` | `true` | at once; also per language |
| `editor.learnedSuggestions` | `true`, `false` | `true` | at once; also per language |
| `convert.output` | `replace`, `newTab` | `replace` | at the next conversion |
| `convert.base64Padding` | `true`, `false` | `true` | at the next conversion |
| `convert.base64Strict` | `true`, `false` | `false` | at the next conversion |
| `files.associations` | `{ "<path or *.ext>": "<language id>" }` | `{}` | at once (open files too) |

**Settings editor.** The gear at the bottom of the activity bar, or Ctrl+, (Cmd+, on macOS), opens a **Settings** tab next to the document. Settings and Syntax Colors close the explorer to make room; it opens again when you go back to a file or close them, unless you opened or closed it yourself in the meantime (`layout.toggle {via: tab}`). It lists every setting of the schema with its title, key and description, in the interface language:
- **Sections**: Appearance (color scheme, color theme, syntax color palette, title bar), Editor (file associations, language learning, suggestions, conversions), Files and explorer (file size limits, watcher exclusions, hidden files, colored names), Language, Activity log, Advanced. The **index** at the left lists them with their counts and takes you to one (the one in view is marked); each section's heading closes and opens it, and what you close stays closed while the app runs.
- **Search** stays at the top (with Open settings.json) while the sections scroll below it. It keeps the settings whose key, title, description or value names contain every word typed, in the interface language or in English; only the sections with matches are shown (open), and the index shows how many each has.
- **Changes are saved at once** into `settings.json`, keeping every other key in the file, and apply at once. A number or text that is not allowed is not saved; the row says why.
- A setting set in the file is marked **Modified**; **Reset to default** removes it from the file. A row also shows the problem of an invalid value.
- **Open settings.json** opens the file in the editor, creating it as `{}` if it does not exist yet. Saving it there with Ctrl/Cmd+S applies the changes at once. Settings that have no control in the tab (lists and objects) offer **Edit in settings.json**.

If the file stays open in the editor while the Settings tab changes a value, the editor still shows the old text: close and reopen the file before editing it, or saving it would bring the old value back. A change made to the file outside the app applies at the next start. The **EN / IT** item in the status bar also changes `ui.locale` at once and writes it into the file.

**Layers.** A setting can be given at several levels, from the weakest to the strongest:
1. the default;
2. the user level: `settings.json`;
3. the workspace level: the `settings` of the open [workspace file](#explorer-and-workspaces);
4. the language level: blocks such as `"[python]": { … }` in either file, VS Code style.

The strongest level that holds a valid value wins:
- **Objects** merge key by key with the levels below.
- **Lists and other values** replace them.

Some settings belong to the user level only: `ui.locale` and the `log.*` settings. Only settings meant for a single language can go inside a `[language]` block: today `editor.autocomplete` and `editor.learnedSuggestions`.

```json
{
  "ui.colorScheme": "dark",
  "[python]": { "editor.tabSize": 4 }
}
```

Not available yet:
- **`[language]` blocks** are checked, but they apply only once the editor detects languages.

**Invalid values.** A value of the wrong type, outside the allowed values, or at a level where the setting is not allowed is ignored; the level below applies, which today is the default. The status bar then shows **⚠ N invalid settings**. Its tooltip lists each one with the key, the wrong value, the reason and the value used instead. Each one is also logged once as `settings.invalid {layer, setting, value, reason, used}`.

Two cases give no warning:
- **Unknown keys** are kept in the file and ignored, as they may belong to a newer version.
- **A `settings.json` that is not valid JSON** leaves every setting at its default, and the app never writes over it.

The `log.*` settings are read by the Rust side at startup, which also notes invalid values in the log (`log.config`). A test checks that its defaults and allowed values match that `settings.json`.

## Activity log

Semola Code records what happens while it runs, to help with debugging and with checking manual test sessions. **The log stays on this computer.** Semola Code has no code that sends it anywhere, and git ignores it (`*.log` and `logs/`, checked by `npm run check:no-logs` in `npm run verify`).

**Where:** `logs/` inside the data directory (see above). Each launch writes its own file, `semola-<date>-<time>-<launch>.log`. The date and time in the name are UTC; the lines inside use local time. Past 50 MB a launch continues in a new file. Terminal sessions go to `logs/terminal/`. Startup prints the path: `semola: log file <path>`.

**What is recorded:**
- **Lifecycle:** start (version, OS, data directory, log settings), exit, and crashes (Rust panics, uncaught errors and unhandled promise rejections in the window).
- **Settings:** each read and write of `settings.json`, with its content.
- **Content** (on by default): the environment variables at startup, and, as each feature arrives, file contents, typed text, the clipboard and terminal input and output.
- **Content size:** a single content event keeps at most 1 MB. Above that it keeps the first 1 MB, the full size and the SHA-256 of the whole text.

**What is hidden** (replaced by `[REDACTED]` or `<user>` before anything is written):
- passwords, usernames and session tokens:
  - values of variables and keys whose name contains PASS, PWD (except `PWD`/`OLDPWD`), SECRET, TOKEN, KEY, AUTH, CREDENTIAL, SESSION, COOKIE, USER or LOGNAME;
  - `Authorization`, `Cookie` and `Set-Cookie` header values;
  - `user:password@` in URLs;
  - JWTs;
  - GitHub, Slack, AWS and `sk-` style tokens;
- what is typed in a terminal after a password, passphrase or PIN prompt;
- your account name, where it appears as a word of its own (for example in `/home/<user>/…`).

Redaction is **best effort**. It recognizes these common shapes, not every possible secret: a password pasted into an ordinary text file without a telling key name is recorded as typed. Turn content capture off when that matters.

**Settings** (in `settings.json`, read at startup; see also [Settings](#settings)):

| Key | Values | Default |
| --- | --- | --- |
| `log.captureContent` | `true`, `false`: when false, only the kind, source and size of content are recorded | `true` |
| `log.level` | `error`, `warn`, `info`, `debug`, `trace` | `info` |

`SEMOLA_LOG=<level>` or `--log-level <level>` override `log.level`, in that order. An invalid value is ignored and noted in the log.

**Retention:** at each start Semola Code deletes, in this order:
1. logs older than 14 days;
2. the oldest launch logs beyond 20;
3. the oldest logs until `logs/` holds at most 500 MB.

The current launch's files are never deleted, nor anything that is not a `.log` file in `logs/` or `logs/terminal/`.

**From the app** (command palette, category Developer; see [Commands](#commands)):
- **Open Logs Folder** opens `logs/` in the system's file manager. Only that folder can be opened: the path is fixed in the app's Rust code, and the window has no permission to open anything else (`tauri-plugin-opener`, used from Rust only). If it cannot, the status bar says why.
- **Copy Current Log Path** copies the path of this launch's file. If the clipboard is refused, the status bar shows the path instead, ready to select.
- **Add Log Marker…** opens a one-line box like the palette's. Type a note (for example `start of test 3`) and press Enter: it is written to the log as `log.marker {"text": …}`, so the steps of a manual test are easy to find. The text is trimmed and cut to 1000 characters, and goes through the same redaction as everything else. Esc, a click outside or an empty text write nothing. If `log.level` is `warn` or `error` for this run, the marker would be dropped, and the status bar says so instead of confirming.
- **Full log** in the status bar (bottom left) is shown while content capture is on for this run. Click it to open Settings at the log settings (`log.captureContent`, `log.level`); changes there apply at the next start.

These commands work only while the activity log is running.

**Deleting the log:** close Semola Code and delete the `logs/` folder in the data directory. It is recreated at the next start.

## How work is done here

Work runs through the agent workflow in [`agents/`](agents/), [`skills/`](skills/) and
[`instructions/`](instructions/):
Promptizer → Prompter → Planner → Executor, with manual handoffs only.

- Project rules: [project-context.md](project-context.md)
- Template guide: [agent-workflow-docs/QUICKSTART.md](agent-workflow-docs/QUICKSTART.md); complete user guide: [agent-workflow-docs/docs/USER_GUIDE.md](agent-workflow-docs/docs/USER_GUIDE.md)
- Audit trail per task: `WORKFLOW_HANDOFFS/<task-slug>/`
- Contribution rules (commits, branches, hooks): [CONTRIBUTING.md](CONTRIBUTING.md)

Validate a handoff (needs Python ≥ 3.11 and `jsonschema` ≥ 4.23; a local `.venv` is ignored by git):

```sh
python -m venv .venv && .venv/bin/pip install "jsonschema>=4.23.0"
.venv/bin/python skills/agent-workflow/validate_handoff.py WORKFLOW_HANDOFFS/<task-slug>/plan.r1.approved.json --check-files --require-approved-plan
```

## License

[MIT](LICENSE)
