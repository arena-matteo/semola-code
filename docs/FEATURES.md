# Semola Code — Feature Specification

Status: draft, 2026-12-04; TX group added 2026-12-05 by evolution EV-001, DG group by EV-002; FX-06, SC and AI groups and milestone M4 on 2026-12-12 by EV-003. Workflow task: `kb-feature-spec`. Derived from `docs/KNOWLEDGE_BASE.md` (KB topic letters in brackets) and `docs/STACK_DECISION.md`.

## Legend

- **Origin**: `requested` = explicitly asked for by the product owner; `baseline` = expected of any modern editor (KB §a).
- **Priority** (MoSCoW): Must / Should / Could / Won't (this release).
- **Complexity**: S (≤ 2 days), M (≤ 1 week), L (> 1 week) — rough, single developer, **UNVERIFIED** until M0 calibrates velocity.
- **Milestone**: M0 Skeleton → M1 MVP → M2 Full → M3 Later → M4 Integrations.

## Requested features (owner list)

Every owner-requested feature, by exact name, with its matrix IDs:

| Requested feature | IDs |
| --- | --- |
| Multi-root project explorer | FX-01 |
| Create file/folder with any extension | FX-02 |
| JSON/XML structure outline | OL-01, OL-02 |
| YAML/TOML structure outline | OL-03 |
| Integrated terminal | TM-01, TM-02 |
| Syntax detection and highlighting | SX-01, SX-02, SX-03, SX-04 |
| Color themes (Google-like and Xcode-like) | TH-01, TH-02, TH-03 |
| Formatter | FM-01, FM-04 |
| User-defined formatting rules | FM-02, FM-03 |
| Suggest save format | SF-01 |
| Epoch converter | EP-01, EP-02 |
| JSON/XML/text comparator | DF-01, DF-02, DF-03 |
| Syntax-aware autocomplete | AC-01, AC-02, AC-03, AC-04 |
| Portable, cross-platform, lightweight | PL-01, PL-02, PL-03 |
| Italian and English UI | ED-15 |
| VS Code / Xcode-like layout | UI-01, UI-02, UI-03 |
| Text conversions (Notepad++-like, e.g. Base64 ↔ text) | TX-01, TX-02, TX-03, TX-04, TX-05, TX-06, TX-07, TX-08, TX-09 |
| Activity log (debugging and test verification) | DG-01, DG-02 |
| File and folder icons and colors (explorer) | FX-06 |
| Source control (git status, history, GitHub/GitLab) | SC-01, SC-02, SC-03 |
| Claude integration (chat, Claude Code in the terminal) | AI-01, AI-02 |
| Syntax color palettes (made in the app, per language, export and import) | TH-04 |

## Feature matrix

| ID | Name | Description | Origin | Priority | Cx | Depends on | Milestone |
| --- | --- | --- | --- | --- | --- | --- | --- |
| PL-01 | Portable mode | No installer/admin; settings, sessions, themes, rules in `./data/` next to the executable, or a dir given by `--data-dir` / `SEMOLA_DATA_DIR` (KB §a, §b) | requested | Must | M | — | M0 |
| PL-02 | Cross-platform builds | Windows x64, macOS (arm64 + x64), Linux x64 portable artifacts built in CI (KB §b) | requested | Must | L | PL-01 | M0 |
| PL-03 | Lightweight budgets | Cold-start and idle-RAM budgets measured per OS and gated in CI (targets in ROADMAP) | requested | Must | M | PL-02 | M0 |
| PL-04 | Single instance and open-with | Second launch forwards file paths to the running window; CLI `semola <path…>` | baseline | Should | M | PL-01 | M2 |
| UI-01 | Workbench layout | Activity bar, left sidebar, tabbed editor area, bottom panel, status bar; resizable, collapsible (KB §a) | requested | Must | M | — | M0 |
| UI-02 | Layout persistence | Panel sizes/visibility, view and tab remembered per workspace; the window, the terminal tabs and the epoch converter as they were left (m1-remember-session) | baseline | Should | S | UI-01, PL-01 | M1 |
| UI-03 | Title bar drawn by the app | The window's title bar, drag, double-click and buttons drawn in the selected theme's colors on Linux and Windows (native buttons on macOS), `window.titleBarStyle` to use the system's from the next start; form controls in the theme's colors too. Owner request 2026-12-12 (ROADMAP D17). Delivered by m1-title-bar | requested | Must | S | UI-01, TH-01 | M1 |
| ED-01 | Core text editing | CodeMirror 6 editor: line numbers, folding, bracket matching, auto-indent, soft wrap toggle (KB §c) | baseline | Must | S | UI-01 | M0 |
| ED-02 | Undo/redo | Per-buffer transactional history, survives tab switches (KB §a) | baseline | Must | S | ED-01 | M0 |
| ED-03 | Multi-cursor and column selection | Alt+Click, add cursor above/below, select all occurrences, box selection (KB §a) | baseline | Must | S | ED-01 | M1 |
| ED-04 | Find/replace with regex | In-file find/replace: case, whole word, regex, preserve case, replace all (KB §a) | baseline | Must | M | ED-01 | M1 |
| ED-05 | Find in files | Workspace search with regex and include/exclude globs; results in sidebar (KB §a) | baseline | Should | M | FX-01 | M2 |
| ED-06 | Tabs | Open/close/reorder, dirty marker, close-others, middle-click close, preview tab (KB §a) | baseline | Must | M | UI-01 | M1 |
| ED-07 | Split view | Two editor groups side by side; move tab between groups (KB §a) | baseline | Should | M | ED-06 | M2 |
| ED-08 | Command palette | Fuzzy-searchable list of all commands with keybinding hints (KB §a) | baseline | Must | M | UI-01 | M1 |
| ED-09 | Default keybindings | VS Code-compatible default keymap per OS | baseline | Must | S | ED-08 | M1 |
| ED-10 | User keybinding overrides | `keybindings.json` in data dir; conflict detection | baseline | Should | M | ED-09 | M2 |
| ED-11 | Settings | Layered JSON settings (default < user < workspace < language), settings UI with search (KB §a) | baseline | Must | M | PL-01 | M1 |
| ED-12 | Session restore | Reopen workspace (delivered with UI-02 in M1), tabs, cursor positions; hot exit backups of unsaved buffers in data dir (KB §a) | baseline | Should | M | ED-06, ED-11 | M2 |
| ED-13 | Encoding handling | Detect BOM/UTF-8/legacy (chardetng); show and change encoding; reopen with encoding (KB §a) | baseline | Must | M | ED-01 | M1 |
| ED-14 | EOL handling | Detect LF/CRLF/CR, show in status bar, convert (KB §a) | baseline | Must | S | ED-01 | M1 |
| ED-15 | i18n IT/EN | All UI strings in catalogs; English default, Italian complete; CodeMirror phrases translated (KB §a) | requested | Must | M | UI-01 | M1 |
| ED-16 | Large-file handling | Above threshold: plain mode (no highlight/outline/autocomplete), warning banner; never freeze UI (KB §a) | baseline | Must | M | ED-01, SX-01 | M1 |
| ED-17 | Status bar | Language, encoding, EOL, indentation, cursor Ln/Col, selection count; each item clickable (KB §a) | baseline | Must | S | UI-01 | M1 |
| ED-18 | Go to line / quick open | Ctrl+G go to line; Ctrl+P fuzzy file open across roots | baseline | Should | M | FX-01, ED-08 | M2 |
| ED-19 | Auto save | off / afterDelay / onFocusChange (KB §a) | baseline | Could | S | ED-11 | M2 |
| ED-20 | Minimap | Document overview strip | baseline | Could | M | ED-01 | M3 |
| FX-01 | Multi-root project explorer | Add/remove multiple root folders; tree with lazy loading; `.semola-workspace` file (KB §f) | requested | Must | M | UI-01 | M1 |
| FX-02 | Create file/folder with any extension | New file/folder in any folder; any name incl. dotfiles and no extension; OS-reserved names rejected (KB §f) | requested | Must | S | FX-01 | M1 |
| FX-03 | Rename/delete/move | Rename, delete to OS trash, drag-move, copy path, reveal in OS file manager | baseline | Should | M | FX-01 | M2 |
| FX-04 | File watching | External changes refresh tree; clean buffers reload, dirty buffers prompt (KB §f) | baseline | Must | M | FX-01 | M1 |
| FX-05 | Import `.code-workspace` | Read folder list from VS Code workspace files (KB §f) | baseline | Could | S | FX-01 | M3 |
| FX-06 | File and folder icons and colors | Explorer rows and tabs show an icon per file type (from the language registry and special file names) and per folder kind (`src`, `test`, `docs`, `.git`, `node_modules`…, open and closed), colored by the active theme; icons original or permissively licensed (KB §p). Added 2026-12-12 (owner, EV-003). Delivered by m1-file-icons (2026-12-17): icons drawn for Semola Code; in the explorer the icon and the name have the color of the syntax palette, else of the theme (owner's decision), with the setting `explorer.colorNames`; in the tabs only the icon | requested | Should | M | FX-01, SX-02, TH-01 | M1 |
| OL-01 | JSON/XML structure outline | Sidebar tree of objects/arrays/keys (JSON) and elements/attributes (XML), built from syntax tree, live-updated (KB §g). Delivered by m1-outline-json-xml (2026-12-14): an Outline view of its own in the activity bar, under Explorer and Search (owner, plan r2), also for HTML/Vue, Markdown, INI and properties (owner's decision) | requested | Must | M | SX-01, UI-01 | M1 |
| OL-02 | Outline click-to-jump | Click node → cursor to source position and select; cursor move highlights node (KB §g). Delivered by m1-outline-json-xml (2026-12-14): click and Enter select, follow cursor with reveal (`outline.followCursor`), a text filter | requested | Must | S | OL-01 | M1 |
| OL-03 | YAML/TOML structure outline | Same outline for YAML (and TOML if a tree parser is available) (KB §g). Delivered early, in M1, by m1-outline-json-xml (2026-12-14), the owner having widened that task: YAML from its syntax tree, TOML by a line reader, without a new dependency | requested | Could | M | OL-01 | M2 |
| TM-01 | Integrated terminal | Bottom-panel terminal (xterm.js + portable-pty), default shell per OS, resize, copy/paste, cwd = workspace root (KB §e); back end in `m1-terminal-backend`, panel in `m1-terminal-panel`. Delivered by m1-terminal-backend (2026-12-14) and m1-terminal-panel (2026-12-14): a terminal in the panel, xterm.js, keys as in VS Code, find, links, theme colors; its text colored with the palette and the theme by m1-terminal-panel CR-002 (2026-12-16) | requested | Must | L | UI-01 | M1 |
| TM-02 | Terminal tabs and profiles | Multiple terminals; shell profiles in settings (path, args, env) (KB §e). Terminal tabs delivered early by m1-terminal-panel CR-001 (2026-12-16, owner's request): tabs like the file tabs, folder choice, names, keys; the profiles remain for M2 | requested | Should | M | TM-01, ED-11 | M2 |
| SX-01 | Syntax detection and highlighting: highlighting | Highlighting for every language with a CodeMirror mode (owner, 2026-12-12: 301 of 310, more than the top ~50), lazy-loaded (KB §d) | requested | Must | L | ED-01 | M1 |
| SX-02 | Syntax detection and highlighting: language detection | Override → filename → extension → shebang → content heuristics → plain text (KB §d) | requested | Must | M | SX-01 | M1 |
| SX-03 | Manual language selection | Status-bar picker and command; per-file association override (KB §d). Delivered by m1-language-picker (2026-12-12): Change Language Mode with Auto Detect; remembered only now, for the file or for its extension in `files.associations` (workspace file, else user settings) | requested | Must | S | SX-01, ED-17 | M1 |
| SX-04 | Content-based detection for untitled buffers | Sniff JSON/XML/YAML/HTML/shell etc. while typing in untitled buffers (KB §d). Delivered by m1-untitled-files (2026-12-15), with the detection steps of m1-language-registry | requested | Should | M | SX-02 | M2 |
| TH-01 | Color themes: bundled set | Google-like light/dark and Xcode-like light/dark, plus GitHub-like, Solarized-like, Modern-like and Gruvbox-like light/dark (the owner's examples, 2026-12-12), original palettes (KB §k). Delivered by m1-themes (2026-12-12): six families light/dark, `ui.theme`, Color Theme… with preview, user themes in `<data>/themes` | requested | Must | M | ED-01, UI-01 | M1 |
| TH-02 | Follow OS light/dark | Auto switch with OS appearance; manual override (KB §k). Delivered: each family's variant follows `ui.colorScheme` and the OS (m1-themes) | requested | Should | S | TH-01 | M1 |
| TH-03 | VS Code theme JSON import | Load a whole `*-color-theme.json` subset (workbench colors + tokenColors) as a user theme (KB §k). Importing only a theme's syntax colors is part of TH-04 (EV-004) | requested | Should | M | TH-01 | M2 |
| TH-04 | Syntax color palettes | An editor in the app for named syntax palettes: about 30 color categories that the parsers tell apart (e.g. member-access operator, variable, class, function defined and called, operator, primitive type), a color for the light and the dark variant of each, general colors plus exceptions for one language, live preview with a contrast warning; a palette is used over any color theme or saved as the adjustments of one theme family; export to a JSON file and import (also a VS Code theme's syntax colors) (KB §q). Owner request 2026-12-12/13 (ROADMAP D18). Delivered by m1-syntax-palettes (2026-12-13) | requested | Must | L | TH-01, ED-11 | M1 |
| FM-01 | Formatter | Format document/selection: JSON, XML built-in; web/Markdown/YAML via Prettier standalone (KB §i) | requested | Must | L | SX-02 | M2 |
| FM-02 | User-defined formatting rules | Declarative `formatting-rules.json` (schema-validated) applied on format/save (KB §i) | requested | Must | L | FM-01 | M2 |
| FM-03 | Formatting rules editor UI | Form UI to create/edit/reorder/enable rules with live preview (KB §i) | requested | Must | M | FM-02 | M2 |
| FM-04 | EditorConfig support | Apply `.editorconfig` indentation/EOL/charset/trim/final-newline (KB §i) | baseline | Should | M | FM-02 | M2 |
| FM-05 | External formatter hook | Per-language external CLI formatter via stdin/stdout (KB §i) | baseline | Could | M | FM-01 | M3 |
| SF-01 | Suggest save format | On save of untitled/mismatched file, suggest detected format's extension; never auto-apply (KB §j). Delivered by m1-suggest-save-format (2026-12-14) for files without an extension or with a language chosen by hand: a bar after Ctrl+S with Rename (on disk), Keep and Never (with Undo and commands to turn it on again), Save As pre-filled; untitled documents by T72 m1-untitled-files (2026-12-15), their Save As pre-filled with the extension | requested | Must | S | SX-02 | M1 |
| EP-01 | Epoch converter | s/ms/µs/ns ↔ human date, unit auto-detect, timezone selector, live "now", copy (KB §l). Delivered by m1-epoch-converter (2026-12-21): a tab of the bottom panel and the command Epoch: Open Converter; reverse conversion from a date in a zone or with its own offset, summer-time gaps and overlaps named; the zone and the fields last for the session | requested | Must | M | UI-01, ED-15 | M1 |
| EP-02 | Convert selection as epoch | Command/context action on a selected number (KB §l) | requested | Could | S | EP-01 | M2 |
| DF-01 | JSON/XML/text comparator: text mode | Compare two tabs/files/clipboard; side-by-side and inline; ignore whitespace/EOL (KB §m) | requested | Must | M | ED-06 | M2 |
| DF-02 | JSON/XML/text comparator: semantic JSON diff | Key-order and whitespace-insensitive canonical diff + structural change list (KB §m) | requested | Must | M | DF-01 | M2 |
| DF-03 | JSON/XML/text comparator: semantic XML diff | Attribute-order and whitespace-insensitive canonical diff (KB §m) | requested | Must | L | DF-01 | M2 |
| AC-01 | Syntax-aware autocomplete | Completions from language keywords, buffer words and syntax-tree symbols for the detected or user-selected language (KB §h). Delivered by m1-autocomplete-basic (2026-12-30): while typing and with Trigger Suggest, keywords for 214 languages, words learned from the user's corrections, settings `editor.autocomplete` and `editor.learnedSuggestions` also per language | requested | Must | M | SX-02 | M1 |
| AC-02 | Snippets | Built-in + user snippets per language (VS Code-style JSON) (KB §h) | requested | Should | M | AC-01 | M2 |
| AC-03 | LSP client (optional) | User-configured external language servers (KB §h) | requested | Could | L | AC-01 | M3 |
| AC-04 | Language-aware auto-correction | Typos corrected to (or offered as) the nearest known word of the detected or user-selected language: its keywords and the words learned from the user's corrected files; switchable in settings (`editor.autoCorrect`). Added 2026-12-12 (owner, m1-language-registry) | requested | Should | M | SX-02, AC-01 | M2 |
| TX-01 | Text conversions framework | "Convert" commands in the palette and editor context menu; act on the selection or the whole document; result replaces the text as one undoable edit or opens in a new tab (setting); errors are shown and never change the text (KB §n). Delivered by m1-text-conversions | requested | Must | M | ED-01, ED-08 | M1 |
| TX-02 | Base64 encode/decode | Standard and base64url alphabets, padding on/off, strict/loose decode; text via UTF-8 bytes; non-UTF-8 results shown as hex with "Save bytes as file…", which first shows a risk warning popup (Cancel is the default) (KB §n). Delivered by m1-text-conversions | requested | Must | S | TX-01 | M1 |
| TX-03 | URL encode/decode | Percent-encode/decode a URI component; lone surrogates reported, not thrown (KB §n). Delivered by m1-text-conversions | requested | Must | S | TX-01 | M1 |
| TX-04 | Hex ↔ text | Base16 encode/decode with output format (spaced, plain, `0x` prefix); auto-detect input format (KB §n) | requested | Should | S | TX-01 | M2 |
| TX-05 | Case conversion | Uppercase, lowercase, Proper Case, Sentence case, iNVERT cASE, plus camelCase, snake_case, kebab-case (KB §n) | requested | Should | S | TX-01 | M2 |
| TX-06 | Escape/unescape | JSON string, HTML entities, Unicode `\uXXXX` escapes (KB §n) | requested | Should | S | TX-01 | M2 |
| TX-07 | Quoted-printable encode/decode | Quoted-printable conversion of the selection (KB §n) | requested | Could | S | TX-01 | M2 |
| TX-08 | Hash of selection | MD5, SHA-1, SHA-256, SHA-512 of the selection or document, copied to the clipboard; may run as a Rust command (KB §n) | requested | Could | S | TX-01 | M2 |
| TX-09 | Base32 encode/decode | RFC 4648 Base32 conversion (KB §n) | requested | Could | S | TX-01 | M2 |
| DG-01 | Activity log | Local log of all activity in `data/logs/` from the first launch: lifecycle, commands, file operations, settings, terminal, errors; full content capture (file text, editor changes, clipboard, terminal I/O, environment) with redaction of passwords, usernames and session tokens; retention and size caps; never uploaded (KB §o) | requested | Must | M | PL-01 | M0 |
| DG-02 | Log access | Commands "Open logs folder", "Copy current log path", "Add log marker…" (for test sessions); "Full log" status-bar indicator; log level and content capture in settings (KB §o) | requested | Should | S | DG-01, ED-08, ED-11 | M1 |
| SC-01 | Source control: git status | Files of a local git repository marked modified, added, untracked, deleted, ignored or in conflict, with a letter at the right of explorer rows, their folders and tabs (not by the color of the name, which FX-06 uses); current branch in the status bar; refreshed by file watching; read-only, no account (KB §p). Added 2026-12-12 (owner, EV-003) | requested | Should | M | FX-01, FX-04, FX-06 | M2 |
| SC-02 | Source control: history and graph | A section of the activity bar: branches, commit list, a graph of branches and merges, a commit's details and changed files with their diff; local repository (KB §p) | requested | Could | L | SC-01, DF-01 | M4 |
| SC-03 | Source control: GitHub and GitLab accounts | Sign in to GitHub and GitLab (also self-hosted) with the device flow; list the user's projects, browse branches and commit history in the history section, clone a project into a chosen folder; tokens only in the OS credential store, never in settings or logs (KB §p) | requested | Could | L | SC-02, PL-01, DG-01 | M4 |
| AI-01 | Claude integration: chat | A panel to chat with Claude through the Messages API with streaming, with the selection or file as context on request; the API key only in the OS credential store, never in settings or logs (KB §p) | requested | Could | L | UI-01, DG-01 | M4 |
| AI-02 | Claude integration: Claude Code in the terminal | `claude` runs in the integrated terminal once installed; a ready "Claude Code" terminal profile when the command is found (KB §p) | requested | Could | S | TM-01, TM-02 | M2 |

## Milestones

| Milestone | Goal | Feature IDs |
| --- | --- | --- |
| **M0 Skeleton** | Runnable Tauri window with workbench layout and a plain CodeMirror editor; portable data dir; activity log; CI building portable artifacts on 3 OSes; start/RAM measured | PL-01, PL-02, PL-03, UI-01, ED-01, ED-02, DG-01 |
| **M1 MVP** | Daily-usable editor: explorer with file icons, tabs, highlighting + detection, themes and syntax palettes, terminal, JSON/XML outline, epoch converter, suggest save format, basic autocomplete, text conversions (Base64, URL), IT/EN | UI-02, UI-03, ED-03, ED-04, ED-06, ED-08, ED-09, ED-11, ED-13, ED-14, ED-15, ED-16, ED-17, FX-01, FX-02, FX-04, FX-06, OL-01, OL-02, TM-01, SX-01, SX-02, SX-03, TH-01, TH-02, TH-04, SF-01, EP-01, AC-01, TX-01, TX-02, TX-03, DG-02 |
| **M2 Full** | Formatter + rules engine/UI, comparators, split view, session restore, search, snippets, theme import, terminal profiles (with Claude Code), git status, more text conversions | PL-04, ED-05, ED-07, ED-10, ED-12, ED-18, ED-19, FX-03, OL-03, TM-02, SX-04, TH-03, FM-01, FM-02, FM-03, FM-04, EP-02, DF-01, DF-02, DF-03, AC-02, AC-04, TX-04, TX-05, TX-06, TX-07, TX-08, TX-09, SC-01, AI-02 |
| **M3 Later** | Optional extras | ED-20, FX-05, FM-05, AC-03 |
| **M4 Integrations** | Git history with a graph, GitHub/GitLab accounts and remote history, Claude chat (added 2026-12-12, EV-003) | SC-02, SC-03, AI-01 |

## Won't (this release)

- Extension marketplace / third-party plugin API (runtime code loading conflicts with "light" and the security model).
- Debugger, remote development. (Git integration moved out of this list on 2026-12-12: SC-01 to SC-03, EV-003.)
- Bundled language servers.
- SAML decoding among the text conversions (offered by the Notepad++ MIME Tools plugin, KB §n; too niche).

## Counts

77 features: Must 42 · Should 21 · Could 14. Every `requested` feature is Must except OL-03 (Could; owner said "optionally YAML/TOML"), TM-02, SX-04, TH-02, TH-03, AC-02, AC-04, TX-04, TX-05, TX-06, DG-02 (Should) and EP-02, AC-03, TX-07, TX-08, TX-09 (Could), which are refinements of a Must feature, and the features added by EV-003 on 2026-12-12: FX-06, SC-01 (Should) and SC-02, SC-03, AI-01, AI-02 (Could), because the owner left their timing to the agent ("quando lo ritieni opportuno") and they come after the MVP's Musts.
