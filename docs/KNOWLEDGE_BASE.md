# Semola Code — Knowledge Base

Status: research snapshot, 2026-12-04 (topics n and o added 2026-12-05 by evolutions EV-001 and EV-002, topic p 2026-12-12 by EV-003). Workflow task: `kb-feature-spec`.

Conventions used in this document:

- `[Sn]` points to an entry in [Sources](#sources). Every source listed there was actually retrieved during this task.
- **UNVERIFIED** marks a claim that the retrieved sources do not state. Treat it as a hypothesis to confirm in M0, never as a fact.
- Versions are given only where a retrieved page showed them. Where it did not, none is given.

Product frame: Semola Code is a portable (no installer, no admin rights), cross-platform (Windows, macOS, Linux), lightweight code and text editor. Its layout follows VS Code and Xcode: left sidebar, tabbed central editor, bottom panel, status bar.

---

## a. Baseline editor features

**Summary.** VS Code documents the baseline a user expects from a modern editor [S64][S65]:

- **Multi-cursor and column selection.** Alt+Click adds a cursor. Ctrl+Alt+Up/Down (Shift+Alt+Up/Down on Linux) adds cursors above or below. Ctrl+Shift+L selects all occurrences. Shift+Alt+drag makes a box selection [S64].
- **Find and replace.** Options for match case, whole word and regular expression, plus *preserve case* on replace. Search across files supports regex and include/exclude globs [S64].
- **Auto save and hot exit.** Auto save can be `off`, `afterDelay` (1000 ms by default), `onFocusChange` or `onWindowChange`. Hot exit keeps unsaved buffers across restarts, in a per-OS backup folder [S64].
- **Layout.** Activity Bar, Primary Side Bar, Editor (editor groups for split view), Panel below the editor, Status Bar, Command Palette, Minimap, Breadcrumbs [S65].
- **Settings.** Layered: default < user < workspace < workspace folder < language-specific. Objects merge key by key; primitives and arrays are replaced [S68]. The precedence order came from an extractor summary of the page: UNVERIFIED wording, but the layering itself is stated.
- **Portable mode.** VS Code keeps all state in a `data` folder next to the executable on Windows and Linux, and in `code-portable-data` beside the `.app` on macOS. On macOS, quarantine can block that folder; the fix is `xattr -dr com.apple.quarantine` [S69].
- **Encoding.** `encoding_rs` implements the WHATWG Encoding Standard. It does not encode UTF-16 (output is UTF-8), has no UTF-32, and treats ISO-8859-1 as windows-1252 [S66]. `chardetng` detects the encoding of legacy content and is built to pair with `encoding_rs` [S67].
- **Large files.** CodeMirror 6 renders only the viewport plus a margin, and keeps height information for the whole document [S15]. Its demo loads "a document of a few million lines", and highlighting pauses when the parser falls behind [S16]. Ace states 4,000,000 lines as its tested upper limit [S21].
- **i18n.** CodeMirror translates its own UI strings through the `EditorState.phrases` facet [S17]. The application shell needs its own catalog (IT/EN).
- **Undo/redo, tabs, keybindings, command palette.** Undo/redo is CodeMirror's transaction-based history: state changes are transactions dispatched to an immutable state [S15]. Tabs, keybindings and the command palette are shell features; VS Code is the UX reference [S64][S65].

**Key design decisions.**

1. Settings are stored as JSON in a portable data directory. The default is `./data/` next to the executable, and it can be overridden by a CLI flag or an environment variable. The layering copies VS Code's: user, then workspace, then language-specific.
2. Hot exit (session restore) writes buffer backups into the same portable data directory, never into the OS user profile.
3. Encodings: UTF-8 by default, with BOM detection. Legacy detection uses `chardetng` with `encoding_rs`; saving in the original encoding is optional. UTF-16 save needs a custom encoder, because `encoding_rs` does not provide one [S66].
4. Large files: above a configurable threshold (proposal: 20 MB, **UNVERIFIED** as a good value; measure in M0), open in "large file mode". That mode turns off highlighting, folding, minimap and autocomplete, and loads the file in chunks.
5. EOL is detected on load (LF, CRLF or CR), shown in the status bar, and can be converted on save.

**Libraries and licenses.** CodeMirror 6, MIT [S14]. `encoding_rs`, Apache-2.0 OR MIT [S66]. `chardetng`: license not shown on docs.rs, **UNVERIFIED** [S67].

**Sources.** S14, S15, S16, S17, S21, S64, S65, S66, S67, S68, S69.

---

## b. Cross-platform lightweight stacks

**Summary.**

| Stack | Facts from sources | License |
| --- | --- | --- |
| **Tauri 2** | Uses the system webview: WebView2 on Windows, WKWebView on macOS, webkit2gtk on Linux. Rust backend (TAO + WRY). "A minimal Tauri app can be less than 600KB" [S1][S2]. WebView2 comes preinstalled on Windows 11 [S2]. Installers are MSI or NSIS, with WebView2 modes: downloadBootstrapper (default), embedBootstrapper ~1.8 MB, offlineInstaller ~127 MB, fixedVersion ~180 MB, skip [S3]. AppImage bundles its dependencies; build on Ubuntu 22.04 or Debian 12 to avoid GLIBC errors [S4]. Latest release seen: tauri v2.13.0, "28 Nov" [S7]. | Apache-2.0 / MIT [S42] (plugins workspace; core repo license **UNVERIFIED**) |
| **Electron** | Embeds Chromium and Node.js. Install example shows Electron 45.6.1 / Chromium 156 [S8]. The performance guide gives no numbers, only practices (bundle code, defer `require`) [S8]. | **UNVERIFIED** (not on fetched pages) |
| **Qt** | Dual licensing: Commercial, or Community Edition under LGPL/GPL. The two may not be mixed in one application [S10]. | LGPL/GPL/commercial |
| **Flutter Desktop** | Compiles native Windows, macOS and Linux apps; desktop plugins supported [S9]. Per-platform stability status not stated. | **UNVERIFIED** |
| **egui** | Immediate mode. "In active development", releases bring breaking changes. Multiline text editing with undo. "If you want a GUI that looks native, egui is not for you" [S11]. | MIT OR Apache-2.0 [S11] |
| **iced** | "Currently experimental software". Built-in text inputs [S12]. | MIT [S12] |

**Measured comparison (third party, GitHub CI, empty app) [S13].** The source warns about its margin of error. Debug ⇒ Release:

| Metric | Tauri | Electron | Flutter |
| --- | --- | --- | --- |
| Build size, Windows x64 | ≈3 MB | ≈374 MB | ≈25 MB |
| Build size, macOS arm64 | ≈5 MB | ≈268 MB | n/a |
| Build size, Linux x64 | ≈4 MB | ≈286 MB | n/a |
| Memory, Windows x64 | ≈451 ⇒ ≈313 MB | ≈363 ⇒ ≈282 MB | ≈891 ⇒ ≈104 MB |
| Memory, Linux x64 | ≈272 ⇒ ≈95 MB | ≈716 ⇒ ≈595 MB | n/a |
| Memory, macOS arm64 | ≈236 ⇒ ≈97 MB | ≈480 ⇒ ≈368 MB | n/a |
| Start, Windows x64 | ≈2076 ⇒ ≈658 ms | ≈617 ⇒ ≈193 ms | n/a |
| Start, Linux x64 | ≈30484 ⇒ ≈30228 ms | ≈190 ⇒ ≈111 ms | n/a |

How to read the table:

- Tauri is about 100× smaller to ship than Electron on every OS.
- On Linux and macOS, Tauri uses about 3–6× less memory.
- On Windows the memory picture flips (WebView2 processes are counted), and Electron starts faster.
- The Linux Tauri start time of ~30 s is almost certainly a CI/headless artifact. That reading is **UNVERIFIED**, and M0 must measure start time on real hardware.

**Portable packaging.**

- *Tauri.* The docs cover installers and AppImage only. Running the bare `.exe` without an installer is not stated: **UNVERIFIED**, prototype in M0. On Windows 11 it should work, because WebView2 is preinstalled [S2]. For machines without WebView2, a `fixedVersion` runtime (~180 MB) next to the exe is the documented offline route [S3]. Linux uses AppImage [S4]. macOS uses a `.app` in a zip, which hits quarantine [S69 describes the same problem for VS Code].
- *Electron.* Portable zips are proven by VS Code's portable mode [S69], at ~270–370 MB [S13].

**Terminal support.** `portable-pty` (Rust) works with Tauri [S35]. `node-pty` (native C++ module) works with Electron [S36]. Qt and Flutter terminal widgets were not researched: **UNVERIFIED**.

**Editor component availability.** On webview stacks (Tauri, Electron), CodeMirror 6 and Monaco are both available. Native Rust toolkits offer only basic text editing [S11][S12]: no syntax highlighting, multi-cursor or folding without major custom work. That last point is an inference from the feature lists.

**Key design decisions.** The full comparison is in `docs/STACK_DECISION.md`. Tauri 2 is preferred: size ~3–5 MB, low memory on macOS and Linux, and a mature web editor component. The Windows RAM and start-time gap goes on the risk list.

**Sources.** S1–S13, S35, S36, S42, S69.

---

## c. Editor engines

**Summary.**

| Engine | Facts | License |
| --- | --- | --- |
| **CodeMirror 6** | Modular packages (`@codemirror/state`, `view`, `commands`, languages). Immutable state, transactions, extensions [S15]. Screen-reader support, native mobile selection, bidi, multiple selections, phrase-based i18n, "responsive even on huge documents" [S14]. Needs a bundler (ES modules) [S15]. Theming via `EditorView.theme` + `HighlightStyle` [S23]. Autocomplete API (`CompletionSource`, `completeFromList`, `snippetCompletion`) [S22]. Merge view (side-by-side and unified) [S24]. The GitHub repos (`language-data`, `legacy-modes`, `merge`, the lezer grammars) were **archived on 2026-04-15 and moved to code.haverbeke.berlin** [S18][S19][S24][S45][S46]. | MIT [S14] |
| **Monaco** | "The fully featured code editor from VS Code", generated from VS Code sources. Language services run in web workers, which fail on `file://` and need http(s). Not supported in mobile browsers. ESM build; AMD build deprecated [S20]. | MIT [S20] |
| **Ace** | Over 120 languages and over 20 themes. Handles up to 4,000,000 lines [S21]. | BSD [S21] |
| **tree-sitter based** | Incremental parser in pure C11 with a JavaScript (Wasm) binding [S26]. A parser, not an editor component: it would sit under CodeMirror or a native editor. | **UNVERIFIED** (not on fetched page) |

Package size and latest versions could not be read (npm returned 403). They remain **UNVERIFIED** and get measured in M0 with a bundle analyzer.

**Key design decisions.**

1. **CodeMirror 6** is the editor engine:
   - It is modular, so the bundle includes only what is used, which fits the "light" goal.
   - It works over a custom protocol: Tauri serves assets from its own scheme, which avoids Monaco's `file://` worker problem. That is an inference, **UNVERIFIED**.
   - It ships first-party merge view, autocomplete and i18n hooks.
2. Monaco is rejected: heavier, worker-dependent, and tied to VS Code's release train. Size is **UNVERIFIED**, inferred from its scope.
3. Ace is kept as a reference for its mode list only.
4. **Supply-chain note:** CodeMirror sources moved off GitHub. Pin exact versions, commit the lockfile, and verify the npm package provenance in M0.

**Sources.** S14–S24, S26, S45, S46.

---

## d. Syntax highlighting and language detection

**Summary.**

- **Lezer.** CodeMirror's incremental LR parser generator, MIT, error-tolerant. Produces trees used for highlighting and basic analysis [S25].
- **Legacy modes.** `@codemirror/legacy-modes` ports the CodeMirror 5 stream modes, one module per language, used through `StreamLanguage.define` [S19].
- **`@codemirror/language-data`.** Language metadata plus dynamic loading. `LanguageDescription.matchFilename` matches filename patterns first, then extensions [S18][S22].
- **TextMate grammars.**
  - Format: a plist/JSON with `scopeName`, `fileTypes`, `firstLineMatch` (e.g. `^#!/.*\bruby\b`), `patterns`, `repository`.
  - Regexes match one line at a time; `begin`/`end` handles multi-line constructs.
  - Scopes fall under 11 root groups (comment, constant, entity, keyword, string, …) [S27].
- **Shiki.** Highlights with TextMate grammars, "same engine as your VS Code". Grammars come from `tm-grammars` under permissive licenses; Shiki itself is MIT, v4.6.0 [S28]. Shiki renders static HTML and is not an incremental editor highlighter (inference).
- **tree-sitter.** Incremental, fast enough to "parse on every keystroke", with a Wasm binding [S26].
- **Detection data.**
  - GitHub Linguist's `languages.yml` lists, per language: `extensions`, `filenames`, `interpreters` (for shebangs), `aliases`, `tm_scope`, `ace_mode`. The file runs 10,018 lines [S29].
  - Linguist detects by filename, then extension, then heuristics [S29]. Repo MIT; grammars keep their own licenses [S29].
- **Content-based detection.** `vscode-languagedetection` is an ML model (from guesslang). MIT, minimum 20 characters of content [S30]. highlight.js offers auto-detection across 193 languages [S31].
- **VS Code identifiers.** Lowercase language IDs, with `extensions`, `aliases` and the `files.associations` override [S32].

**Key design decisions.**

1. **Highlighting:** CodeMirror language packages (Lezer) for first-class languages, with `legacy-modes` stream languages filling the long tail. Together they cover the top ~50 languages and the common config/data formats. The exact count is checked in the M1 coverage task: **UNVERIFIED** until then. TextMate/Shiki is not used in the editor: it would need an Oniguruma Wasm engine and is not incremental.
2. **Detection pipeline**, first match wins:
   1. user override (per file, then `files.associations`-style globs);
   2. exact filename (`Dockerfile`, `Makefile`, `.bashrc`);
   3. extension, including compound ones like `.d.ts`;
   4. shebang interpreter;
   5. Emacs/Vim modeline (**UNVERIFIED** as worth the cost; Could);
   6. content heuristics for untitled buffers (JSON/XML/YAML/HTML prefix sniffing first; ML model optional, later);
   7. plain text.
3. **Language registry.** One JSON file generated from Linguist `languages.yml` (MIT) and trimmed to supported languages. Each entry holds ID, name, extensions, filenames, interpreters, CodeMirror loader key and preferred save extension. Topic j reuses the preferred save extension.

**Sources.** S18, S19, S22, S25–S32.

---

## e. Integrated terminal

**Summary.**

- **xterm.js** is a front-end terminal emulator. "Xterm.js is not `bash`": it needs a PTY backend. Addons: fit, webgl, search, web-links, unicode11, serialize, … MIT; npm package `@xterm/xterm` [S33].
- **Flow control.** xterm.js processes about 5–35 MB/s and holds a 50 MB write buffer. The recommended scheme uses watermarks (HIGH 100000, LOW 10000 bytes) to pause and resume the PTY [S34].
- **portable-pty** (part of wezterm) offers a cross-platform PTY behind traits (`PtySystem`, `MasterPty`, `Child`). `native_pty_system()` picks the backend. v0.9.0 [S35]. License not on docs.rs: **UNVERIFIED**.
- **node-pty** uses ConPTY on Windows 10 1809+. Winpty support has been removed. It is a native C++ module [S36]. ConPTY API: `CreatePseudoConsole` / `ResizePseudoConsole` / `ClosePseudoConsole` [S37].
- **Default shell (VS Code).** `$SHELL` on Linux and macOS, PowerShell on Windows. Profiles carry `path`, `args`, `env`, `icon`; settings `terminal.integrated.profiles.<os>` and `defaultProfile.<os>` [S41].
- **PATH.** GUI apps on macOS and Linux do not inherit `$PATH` from shell dotfiles [S4]. A terminal launched from the app therefore needs a login-shell or `-l` strategy.

**Key design decisions.**

1. Rust side: `portable-pty` in the Tauri backend, one PTY per terminal tab. Output streams to the front end through a Tauri channel or event. Input arrives through a command. Resize runs on fit.
2. Front end: xterm.js with the fit, search, web-links and unicode11 addons. The webgl addon is optional and off by default for low RAM: **UNVERIFIED** trade-off.
3. Flow control: watermark ACKs from front end to backend, as in [S34].
4. Default shell:
   - Windows: `pwsh` if present, otherwise `powershell.exe`, otherwise `cmd.exe`. Requires Windows 10 1809+ for ConPTY [S36].
   - macOS and Linux: `$SHELL -l`, fallback `/bin/sh`.
   - Users can define profiles in settings.
5. Working directory: the active workspace root.

**Sources.** S4, S33–S37, S41.

---

## f. File explorer

**Summary.**

- **Multi-root workspaces (VS Code).** A `.code-workspace` JSON (comments allowed) holds `folders: [{path, name}]` plus `settings`, which override user settings. Relative paths are recommended [S40].
- **Tauri fs plugin.**
  - Scope-based permissions (`$HOME`, `$APPDATA`, …); `deny` overrides `allow`; `..` traversal is blocked.
  - `watch` (debounced) and `watchImmediate` sit behind the `watch` feature.
  - Dotfiles need `requireLiteralLeadingDot: false` [S39].
- **`notify` crate** v9.0.0:
  - Backends: inotify (Linux), FSEvents (macOS default), kqueue, and a `PollWatcher` that polls every 30 s by default.
  - `recommended_watcher()` picks the backend for the OS. Debouncers are separate crates.
  - Known issue: WSL2 changes on `/mnt/c` are not seen [S38].

**Key design decisions.**

1. **Workspace file.** `*.semola-workspace` (JSON): `{ "folders": [{"path","name"}], "settings": {} }`. It mirrors the VS Code shape for familiarity, and importing `.code-workspace` (folders only) is a Should.
2. **File access.** Filesystem operations go through custom Rust commands (create, rename, delete-to-trash, read, write). The fs plugin's static scopes are not used, because an editor must open arbitrary user-chosen paths. Each opened root is registered at runtime as the allowed scope, and the Rust side enforces it. This is a **HIGH-risk** design: file-system writes.
3. **Create file/folder.** Any name and extension is accepted, including dotfiles and files with no extension. Names are validated only against OS-reserved names and characters: Windows `CON`, `NUL`, `<>:"/\|?*` (**UNVERIFIED**, not in the fetched sources, from Windows naming rules).
4. **Watching.** `notify` recommended watcher plus a debouncer, one watcher per root, with ignore globs (`.git`, `node_modules`, `target`). An external change reloads clean buffers and prompts for dirty ones.

**Sources.** S38, S39, S40.

---

## g. Structure outline (JSON/XML, optionally YAML/TOML)

**Summary.**

- **`jsonc-parser`** (Microsoft, MIT, ESM-only):
  - `parseTree` returns nodes with `offset`, `length`, `type` and `children`.
  - It also provides `findNodeAtOffset`, `getNodePath`, `format` and `applyEdits`.
  - It tolerates comments and trailing commas through options [S43].
- **`yaml`** (eemeli, ISC): AST nodes carry `range: [start, value-end, node-end]`, and `LineCounter` maps offsets to lines [S44].
- **Lezer grammars** for XML and JSON (MIT) give CodeMirror syntax trees with positions [S45][S46]. Both repos moved to code.haverbeke.berlin.
- `fast-xml-parser` could not be retrieved (HTTP 403), so it is not evaluated.
- VS Code has an Outline view. That claim comes from an extractor summary, **UNVERIFIED** in verbatim text [S65].

**Key design decisions.**

1. The outline is built from the **CodeMirror syntax tree** (Lezer) already in memory: `@lezer/json`, `@lezer/xml`, and the YAML language package (**UNVERIFIED** availability; fall back to `yaml` [S44]). No second parse is needed, and every node has `from`/`to` offsets for click-to-jump.
2. Tree model: `{label, kind (object|array|key|element|attribute|scalar), from, to, children}`, refreshed on parse with a debounce (proposal: 300 ms).
3. JSON nodes show `key: {n}` / `[n]`. XML nodes show `<tag id|name>` with an attribute count.
4. Click jumps to the node and selects it. Moving the cursor highlights the matching tree node (reverse sync, Should). Filtering by text is a Could.
5. TOML is a Could. No first-party CodeMirror TOML package was confirmed, and a legacy-mode stream parser has no tree. **UNVERIFIED**.

**Sources.** S43–S46, S65.

---

## h. Syntax-aware autocomplete

**Summary.** CodeMirror `@codemirror/autocomplete` [S22]:

- A `CompletionSource` returns a `CompletionResult` (or a promise of one), or `null`.
- `completeFromList(list)` serves fixed lists, and `snippetCompletion(template, completion)` adds snippet application.
- Language data can carry `autocomplete` sources, used through the `override` option.

These API details came from extractor summaries of the reference page and are **UNVERIFIED** in wording. VS Code associates snippets with a language ID [S32]. The Language Server Protocol was not researched in this task, so it is **UNVERIFIED** and deferred.

**Key design decisions.**

1. **Phase 1:** completion sources follow the active language, whether detected or chosen by the user:
   - (a) language keywords, from a per-language JSON keyword list;
   - (b) words and identifiers already in the buffer;
   - (c) syntax-tree symbols where a Lezer grammar exists: JSON keys, XML tag and attribute names already used, CSS properties;
   - (d) snippets, built-in and user-defined.
2. Snippet format: VS Code-style JSON (`prefix`, `body`, `description`), stored in the portable data dir under `snippets/<languageId>.json`. Body syntax is mapped to CodeMirror `${n:placeholder}` templates. The exact syntax mapping is **UNVERIFIED**.
3. **Phase 2 (Could):** an optional LSP client, user-configured per language as an external server command. No bundled servers, to keep the app portable and light.

**Sources.** S22, S32.

---

## i. Formatter / pretty-printer and user-defined rules

**Summary.**

- **Prettier.**
  - Has a browser standalone build (`standalone.mjs`); plugins are passed explicitly; no config-file or ignore-file loading.
  - Languages: JS/JSX/TS/Flow, CSS/Less/SCSS, HTML, Vue, Angular, Handlebars, JSON, GraphQL, Markdown, YAML, LWC, MJML [S47][S48].
  - Options: `printWidth` 80, `tabWidth` 2, `useTabs`, `semi`, `singleQuote`, `trailingComma` "all", `endOfLine` "lf", …
  - EditorConfig maps onto them: `max_line_length` → `printWidth`, `indent_size` → `tabWidth`, `indent_style` → `useTabs`, `end_of_line` → `endOfLine` [S48].
- **EditorConfig.**
  - Properties: `indent_style`, `indent_size`, `tab_width`, `end_of_line`, `charset`, `trim_trailing_whitespace`, `insert_final_newline`, `root`.
  - INI format with glob sections; the closest file wins [S49].
- **`jsonc-parser`** `format()` returns edits from `{tabSize, insertSpaces, eol}` [S43].
- **dprint** is a pluggable formatter platform with sandboxed Wasm plugins [S50]. License **UNVERIFIED**.
- **XML pretty-printing.** No library was retrieved. Write a small in-house formatter over the Lezer XML tree: **UNVERIFIED** effort.

**Key design decisions.**

1. **Built-in formatters.**
   - JSON: jsonc-parser.
   - XML: in-house, tree-based.
   - Web languages, Markdown and YAML: Prettier standalone, with its plugins lazy-loaded per language to keep start-up light.
   - Others: generic rules only, step 3 below.
2. **External formatter hook** (Should): a per-language command line (`rustfmt`, `gofmt`, `black`…) configured by the user and run with the file on stdin. It is a process spawn, so **HIGH-risk**.
3. **User-defined formatting rules engine.** A declarative `formatting-rules.json` file in the portable data dir, validated by a JSON Schema. Each rule has:

   ```json
   { "id": "trim-trailing-ws", "languages": ["*"], "when": "onSave|onFormat",
     "type": "trimTrailingWhitespace | insertFinalNewline | indent | regexReplace | maxBlankLines | sortJsonKeys | caseTransform",
     "params": { ... }, "enabled": true, "order": 10 }
   ```

   - Rules run after the language formatter, in `order`.
   - `regexReplace` uses JS RegExp with a timeout or length guard against catastrophic patterns. Timeout enforcement in the UI thread is **UNVERIFIED**; run it in a Worker.
   - `.editorconfig` values are imported as implicit low-priority rules.
4. **Rules UI.** A form-based editor: list, add, edit, reorder, enable/disable, and a live preview on the current buffer. It reads and writes the same JSON file. "Open as JSON" is always available.

**Sources.** S43, S47, S48, S49, S50.

---

## j. Suggest save format

**Summary.** The detection data from topic d (Linguist `extensions` with the primary first [S29], VS Code language IDs [S32]) gives a preferred extension per language.

**Key design decisions.**

1. Trigger: a buffer is saved (or Save As is opened) and either has no extension (untitled), or its extension maps to a language other than the detected or user-selected one.
2. The Save dialog is pre-filled with the preferred extension of the detected language. A non-blocking inline notice also appears: "Looks like JSON — save as `.json`?" with Accept / Keep / Never for this file. **Never auto-apply**: the user's typed name always wins.
3. Confidence gating: suggest only when detection came from the user's selection, a shebang, or strong content heuristics. Weak guesses show nothing.
4. Setting: `files.suggestSaveFormat: true|false` (default true).

**Sources.** S29, S32.

---

## k. Color themes

**Summary.**

- **VS Code theme JSON** has `type` (dark/light), `colors` (workbench IDs such as `editor.background`, `sideBar.background`, `statusBar.background`, `tab.activeBackground`) and `tokenColors` (TextMate scope rules). Colors are `#RGB`, `#RGBA`, `#RRGGBB` or `#RRGGBBAA` [S51][S52].
- **CodeMirror theming** combines `EditorView.theme(spec, {dark})` with `HighlightStyle.define([{tag, color}])` [S23].
- **Not retrieved.** The Material 3 color page [S53] and the Apple HIG color page [S54] loaded without content (client-side rendered). Any claim about Google or Xcode palettes is therefore **UNVERIFIED**.

**Key design decisions.**

1. **Theme file format.** A subset of the VS Code theme JSON:
   - `name`, `type`, `colors` (a mapped subset of workbench IDs, for the shell CSS variables), `tokenColors` (TextMate scopes mapped to Lezer highlight tags through a fixed table, e.g. `comment` → `tags.comment`, `keyword` → `tags.keyword`, `string` → `tags.string`).
   - Unknown keys are ignored. VS Code themes can therefore be imported as-is, approximately.
   - Mapping coverage is **UNVERIFIED** until M2.
2. **Bundled themes (4).** Original palettes, *inspired by* their sources:
   - "Semola Light" and "Semola Dark", with a Google/Material feel: neutral surfaces, a single accent, rounded UI;
   - "Semola Classic Light" and "Semola Classic Dark", with an Xcode feel: high-contrast keywords and a muted background.
   - The themes copy no vendor color files or trademarks.
3. **Light/dark.** Follow the OS by default, with manual override.
4. **Contrast.** Check WCAG AA (4.5:1 for text) with a script in CI. WCAG was not retrieved, so the threshold value is **UNVERIFIED**.

**Sources.** S23, S51, S52, S53, S54.

---

## l. Epoch converter

**Summary.**

- **JS `Date`** stores milliseconds since the epoch, with a range of ±8.64e15 ms [S55].
- **`Temporal`.**
  - `Temporal.Instant` has nanosecond precision (`epochNanoseconds`, `fromEpochNanoseconds`), and `ZonedDateTime` combines an instant, a time zone and a calendar.
  - Status: "Limited availability" [S56]. Whether it is available in WebKitGTK and WKWebView is **UNVERIFIED**.
- **`Intl.DateTimeFormat`** takes IANA zone names or offset IDs in `timeZone` [S57].
- **IANA tz database:** latest 2026f (2026-10-27) [S58].

**Key design decisions.**

1. **Arithmetic** in `BigInt` nanoseconds, so µs and ns never lose precision. `Date` is used only for formatting, at millisecond granularity, with sub-ms digits printed from the BigInt remainder. No Temporal dependency, because webview support is uncertain.
2. **Unit handling.** Input auto-detects the unit by magnitude: 10 digits = s, 13 = ms, 16 = µs, 19 = ns, for current-era dates. Manual override is always available.
3. **Outputs.** ISO-8601 UTC, ISO-8601 in the selected zone, RFC 2822-like local string, relative time ("3 days ago"), and the value in all four units.
4. **Reverse direction.** Human date (date/time picker or ISO text) plus zone gives s/ms/µs/ns.
5. **Zone selector.** Lists zones from `Intl.supportedValuesOf('timeZone')` (named on [S57] only as a link: **UNVERIFIED** API availability in each webview). Defaults to the local zone; UTC is pinned.
6. **Live "now".** Ticks every second (pausable). Clicking copies the value.
7. **Placement.** Bottom panel tab "Epoch", plus the command "Convert selection as epoch".

**Sources.** S55–S58.

---

## m. Comparator / diff (JSON, XML, plain text)

**Summary.**

- **`@codemirror/merge`:** `MergeView` (side-by-side) and `unifiedMergeView` (inline). MIT. Repo moved off GitHub [S24].
- **jsdiff:**
  - Myers O(ND) algorithm; `diffLines`, `diffWords` and `diffJson`, which sorts keys so key order does not matter.
  - Options: `ignoreWhitespace` and `stripTrailingCr`.
  - BSD-3-Clause [S59].
- **jsondiffpatch:** structural deltas; array LCS with optional `objectHash`; RFC 6902 output; HTML/console formatters. MIT, ESM-only [S60].
- **JSON Patch (RFC 6902):** six operations — add, remove, replace, move, copy, test [S61].
- **JCS (RFC 8785):** recursive key sort by UTF-16 code units, ECMAScript number serialization, no whitespace [S62].
- **Canonical XML 1.1:**
  - Attributes are sorted (namespace declarations first) and tags normalized.
  - Whitespace in character content is **kept**.
  - Equal canonical forms imply logical equivalence; the converse is not guaranteed [S63].

**Key design decisions.**

1. **Text diff.** `@codemirror/merge` provides both views (side-by-side and inline), with ignore-whitespace and ignore-EOL toggles.
2. **Semantic JSON diff.**
   1. Parse both sides (jsonc-parser).
   2. Canonicalize: sort keys as in JCS [S62], normalize numbers, optionally drop whitespace.
   3. Show the canonical texts in the merge view.
   4. List structural changes with jsondiffpatch: paths of added, removed and changed values, exportable as RFC 6902.
   5. Option "array order matters" (default on).
3. **Semantic XML diff.**
   1. Parse.
   2. Normalize: canonical attribute order per C14N [S63]; optionally collapse whitespace-only text nodes and trim text (an extension beyond C14N, which keeps whitespace); optionally sort sibling elements, off by default.
   3. Pretty-print and diff.
4. **Inputs.** Two open tabs, a tab and a file, or the clipboard. The language picks the default mode, and text mode is always available.

**Sources.** S24, S59–S63.

---

## n. Text conversions

Added on 2026-12-05 by evolution EV-001 (owner request for Notepad++-like conversions, such as Base64 to text and back).

**Summary.**

- **Notepad++ reference set** (UX reference only):
  - **MIME Tools plugin:** "Base64 Encoding/Decoding", "Quoted-printable Encoding/Decoding", "URL Encoding/Decoding" and "SAML Decoding" [S70]. Its README does not name padding, URL-safe or per-line variants.
  - **Converter plugin:** ASCII → hex and "Hex -> ASCII" (auto-detects the input hex format), with the output format set in an ini file, plus a panel that converts a value to ASCII, decimal, hexadecimal, octal or binary [S71].
  - Both plugins are GPL [S70][S71]: only their feature lists are used, no code.
  - **Built-in case conversion:** Edit › "Convert Case to" with "Uppercase", "lowercase", "Proper Case", "Proper Case (blend)", "Sentence case", "Sentence case (blend)", "iNVERT cASE" and "ranDOm CasE" [S72].
  - **Built-in hashing:** Tools menu, MD5, SHA-1, SHA-256 and SHA-512, each with "Generate", "Generate from Files" and "Generate from Selection into Clipboard", plus the option "Treat each line as a separate string" [S73].
- **RFC 4648** [S74]:
  - Base64 (§4) uses `A–Z a–z 0–9 + /` with `=` padding; base64url (§5) replaces characters 62 and 63 with `-` and `_`, and "should not be regarded as the same as" base64.
  - Base32 (§6), base32hex (§7) and Base16 (§8) are defined in the same document.
  - Padding MUST be included unless the referring specification says otherwise (§3.2); line feeds MUST NOT be added unless specified (§3.1); decoders MUST reject characters outside the alphabet unless specified (§3.3); pad bits MUST be zero (§3.5).
- **Browser APIs:**
  - `btoa` throws for code points above 0xFF; the character-to-byte correspondence holds reliably only up to 0x7F [S75]. So text must be converted to bytes explicitly before encoding. Doing that with `TextEncoder`/`TextDecoder` (UTF-8) is the standard approach, but no retrieved page states it: **UNVERIFIED**.
  - `Uint8Array.fromBase64(string, options)` takes `alphabet` (`"base64"` or `"base64url"`) and `lastChunkHandling` (`"loose"`, `"strict"`, `"stop-before-partial"`), ignores ASCII whitespace, and throws `SyntaxError` on bad input [S76]. Status: "Baseline 2025, newly available", ECMAScript 2027 [S76]. Support in WebKitGTK and WKWebView is **UNVERIFIED**. The options of `toBase64` were not retrieved.
  - `encodeURIComponent` escapes everything except `A–Z a–z 0–9 - _ . ! ~ * ' ( )` as UTF-8 `%XX`, and throws `URIError` on a lone surrogate; `String.prototype.toWellFormed()` replaces lone surrogates with U+FFFD [S77]. "Widely available" [S77].

**Key design decisions.**

1. **One pure codec module** in TypeScript, with no dependency. Every converter maps text (or bytes) to a result or a typed error. It is unit-tested against the RFC 4648 §10 test vectors [S74].
2. **Text ↔ bytes is always explicit.** Encoders read the text as UTF-8 bytes. When a decoder returns bytes that are not valid UTF-8, the result is shown in hex, and the bytes can be saved as a file. This avoids the `btoa` Unicode problem [S75].
3. **Base64 options:** standard or base64url alphabet [S74]; padding on (the RFC default) or off; strict or loose decoding (mirrors `lastChunkHandling` [S76]). `Uint8Array.fromBase64`/`toBase64` are used only after feature detection, with the module's own codec as fallback.
4. **URL encoding** uses `encodeURIComponent`/`decodeURIComponent`. A lone surrogate is reported as an error (with an offer to apply `toWellFormed()`) instead of throwing [S77].
5. **Command surface:** "Convert" commands in the command palette and the editor context menu. They apply to the selection, or to the whole document when there is none. The result replaces the text as one undoable edit, or opens in a new tab (setting). An error never changes the text.
6. **Scope relative to Notepad++:** Base64 and URL first; hex, case conversion (with the [S72] names plus camelCase, snake_case and kebab-case), JSON/HTML/Unicode escapes, quoted-printable [S70], hashing [S73] and Base32 [S74] later. SAML decoding is left out.
7. **Hashing:** whether the Web Crypto API offers MD5 was not retrieved (**UNVERIFIED**), so hashing may run as a Rust command. It spawns no process.

**Sources.** S70–S77.

---

## o. Activity logging

Added on 2026-12-05 by evolution EV-002 (owner request: log all activity from the start, for debugging and for checking manual test sessions; no passwords, usernames or session tokens).

**Summary.**

- **`tauri-plugin-log`** (Rust crate) + **`@tauri-apps/plugin-log`** (JS): the official Tauri 2 logging plugin [S78]. Version 2.10.2; re-exports `fern` and `log` [S79]. "MIT or MIT/Apache 2.0 where applicable"; Linux, Windows, macOS, Android and iOS [S80]. Requires Rust ≥ 1.94 [S78].
  - Targets: `Stdout`, `Webview`, `LogDir { file_name }` and `Folder { path, file_name }` [S78].
  - Default file target: the OS app-logs directory (Linux `$XDG_DATA_HOME/{bundleIdentifier}/logs`, macOS `{homeDir}/Library/Logs/{bundleIdentifier}`, Windows `{FOLDERID_LocalAppData}/{bundleIdentifier}/logs`) [S78]. That is outside the portable data dir.
  - `max_file_size(bytes)`: without a rotation strategy the file is discarded at the limit; `RotationStrategy::KeepAll` is the only variant the guide shows [S78].
  - `level`, `level_for`, `filter` and `format`; timestamps in UTC unless `TimezoneStrategy::UseLocal` [S78].
  - JS API `trace`/`debug`/`info`/`warn`/`error`, `attachConsole`, `attachLogger`; permission `log:default` in the capability file [S78].
- **`log` crate** 0.4.35: macros `error!`, `warn!`, `info!`, `debug!`, `trace!`; the maximum level is `Off` until set [S81].

**Key design decisions.**

1. **Portable location.** A `Folder` target pointing at `<data>/logs/` (PL-01), never `LogDir` [S78]. One file per launch, named with the start time and a session id.
2. **Events.** App lifecycle (version, OS, session id), every command (id, origin, outcome, duration), file operations, settings changes, terminal sessions, conversions, warnings, errors, Rust panics and uncaught front-end errors. Event names follow `<area>.<action>`.
3. **Full content capture** (owner decision, setting `log.captureContent`, default on):
   - file text on open and save, up to 1 MB per event (then the first 1 MB, the size and the SHA-256);
   - every editor change (range, inserted or deleted text);
   - text copied, cut or pasted in the app;
   - terminal input and output, one file per session under `<data>/logs/terminal/`;
   - the environment at startup and at each terminal spawn.
4. **Redaction before writing** (owner decision: no passwords, usernames or session tokens):
   - environment values whose name suggests a credential, user name or session;
   - the OS account name everywhere (`<user>`);
   - credential-like key/value pairs, `Authorization`/`Cookie` headers, URL userinfo, JWTs and well-known token prefixes;
   - terminal input after a password prompt.
   It is pattern-based, so best effort: unit-tested with positive and negative samples, and the limit is documented in the README.
5. **Retention.** Size cap per file with `KeepAll` rotation [S78], plus app-side cleanup: older than 14 days, beyond 20 files or beyond 500 MB in total. Other rotation strategies are **UNVERIFIED**.
6. **Levels.** `info` by default; `debug` through a setting, `--log-level` or `SEMOLA_LOG`. Local time with offset (`TimezoneStrategy::UseLocal` [S78]).
7. **Front end.** A thin wrapper over the JS API [S78], so Svelte code never calls the plugin directly and content always passes through the redaction filter in Rust.
8. **Visibility.** Status-bar indicator "Full log" while content capture is on; commands "Open logs folder", "Copy current log path" and "Add log marker…" for manual test sessions.

**Sources.** S78–S81.

---

## p. Source control, accounts and AI integration

Added on 2026-12-12 by evolution EV-003 (owner request: icons and colors for files and folders, git status, GitHub/GitLab accounts with project and commit-history browsing in a graphical section, Claude in the app and Claude Code from its terminal). Retrieved on 2026-12-12.

**Summary.**

- **Git in Rust.**
  - `gix` 0.91.0, the `Repository` hub of gitoxide [S82], "a tasteful, lean, fast & safe pure Rust implementation of Git", Apache-2.0 or MIT [S83]. Default feature `status` ("information similar to `git status`") and revision walking (`revwalk`, `revision`) [S82]. Its README puts `gix`, `gix-status` and `gix-revwalk` in the "usable" tier: rough but complete docs, "possibly incomplete functionality" [S83]; it does not yet run the integrity checks git2 runs by default [S82].
  - `git2` 0.21.0: bindings to the libgit2 C library, with `repo.statuses()` and a revwalk over the commit graph; "a work in progress … likely lacking some bindings" [S84]. Its and libgit2's licenses are not on the page (**UNVERIFIED**).
  - The `git` executable is the third option (not researched here): no library, but it must be installed.
- **OS credential stores.** `keyring` 4.2.0, Apache-2.0 or MIT [S85][S87]. Default mode `v1` reads and writes secrets "in the native secure stores on Mac, Windows, and *nix" [S87]; it enables the Apple Keychain, Windows native and zbus Secret Service store crates [S86]. Applications that choose their stores per platform should use `keyring-core` with the store crates instead [S85].
- **GitHub.**
  - Device flow for a desktop app: `POST https://github.com/login/device/code`, the user enters the code at `https://github.com/login/device`, the app polls `POST https://github.com/login/oauth/access_token` no faster than `interval` (`slow_down` adds 5 s); the flow must be enabled in the app's settings; no client secret is needed [S88].
  - Commits: `GET /repos/{owner}/{repo}/commits` with `sha` (branch or SHA), `path`, `author`, `since`, `until`, `per_page` (max 100) and `page` [S89].
- **GitLab** (also self-hosted).
  - OAuth 2.0 Device Authorization Grant: `/oauth/authorize_device`, then `/oauth/token` with the device-code grant; introduced in 17.2 behind a flag, on by default in 17.3, generally available in 17.9 [S90] (the same page also says "17.1 and later"). Authorization code with PKCE (S256) is supported and called the most secure [S90].
  - Commits: `GET /projects/:id/repository/commits` with `ref_name`, `path`, `since`, `until`, `all`, `first_parent`, `order` (`default` or `topo`) [S91]; pagination parameters are not on that page (**UNVERIFIED**).
- **Claude.**
  - Messages API: `POST /v1/messages`, optional `anthropic-version` header, streaming with server-sent events (`stream`) [S92]. Base URL and API-key header are not in the part of the page read (**UNVERIFIED**).
  - Claude Code: an agentic coding tool that reads a codebase, edits files and runs commands, in the terminal, IDEs, a desktop app and the browser; installed with a script (`curl … install.sh | bash`, `irm … install.ps1 | iex`), Homebrew or WinGet; started with `claude` in a project folder; it asks to log in (a Claude subscription or Console account) or uses `ANTHROPIC_API_KEY` [S93].
- **File-icon sets.**
  - vscode-icons: code MIT, icons CC BY-SA 4.0, branded icons under their own copyright [S94].
  - Material Icon Theme: MIT; icons drawn from Material Design Icons and Material Symbols, whose licenses the README does not state [S95].
  - Seti UI: MIT [S96].
  - Codicons: code MIT, other content CC BY 4.0; no rights to Microsoft names or logos [S97].

**Key design decisions.**

1. **Icons (FX-06).** Icons are drawn for Semola Code or taken from a set whose license allows bundling (MIT: Seti UI [S96], Material Icon Theme's own icons [S95]); CC BY-SA icons [S94] would oblige share-alike for the icons and attribution; brand logos keep their owners' rights [S94][S97] and are avoided or used per their terms. The task records the chosen set and its notice in `docs/DEPENDENCIES.md`. Colors come from theme tokens.
2. **Git status (SC-01).** Read-only, local. Library choice in the task: `gix` (pure Rust, dual license, status and revwalk [S82][S83]) is preferred to avoid a C dependency; `git2` [S84] or the `git` executable are the fallbacks if `gix` status proves incomplete for the cases needed.
3. **History (SC-02).** The commit graph is built from a revwalk [S82][S84] locally; remote history uses the providers' commit APIs [S89][S91].
4. **Accounts (SC-03).** Sign-in with the device flow on both providers [S88][S90] (no client secret in the app; GitLab self-hosted needs 17.3 or later, otherwise PKCE [S90]). Tokens only in the OS store through `keyring` or `keyring-core` [S85][S86]; never in settings or logs (DG-01).
5. **Claude (AI-01, AI-02).** The chat panel calls the Messages API with streaming [S92]; the user's key is stored like the tokens above. Claude Code needs no integration beyond the terminal: `claude` runs there once installed [S93]; a terminal profile only saves typing.

**Sources.** S82–S97.

---

## q. Syntax color customization

Added on 2026-12-13 by evolution EV-004 (owner request: syntax color palettes made in the app, with colors per category for light and dark, general and per language, used over any color theme or as one theme's adjustments, exported to and imported from a file).

**Summary.**

- **VS Code user customization of syntax colors.**
  - "To tune the editor's syntax highlighting colors, use editor.tokenColorCustomizations in your user settings.json file" [S98]. The page's example sets simple keys such as `comments`, `variables` and `keywords`, inside per-theme blocks named like `"[Monokai]"`, `"[Abyss][Red]"` and the wildcard `"[*Dark*]"` [S98].
  - For finer rules it says "you can do so by directly specifying TextMate theme color rules" [S98]; the key that holds them is shown only in an image on that page, so its name (`textMateRules`) is **UNVERIFIED**.
  - Semantic tokens: `editor.semanticTokenColorCustomizations` with `"enabled"` and `"rules"` per theme block, e.g. `"*.declaration": { "bold": true }` [S98].
- **Semantic tokens** (VS Code). Standard types: namespace, class, enum, interface, struct, typeParameter, type, parameter, variable, property, enumMember, decorator, event, function, method, macro, label, comment, string, keyword, number, regexp, operator. Standard modifiers: declaration, definition, readonly, static, deprecated, abstract, async, modification, documentation, defaultLibrary [S99]. A selector has the form `(*|tokenType)(.tokenModifier)*(:tokenLanguage)?`, e.g. `variable.readonly:java`; a theme sets them in `semanticTokenColors` with a color or `{ foreground, bold, italic, underline }` [S99]. A table maps semantic types to TextMate scopes as a fallback (e.g. function to `entity.name.function`) [S99].
- **TextMate scopes.** "A scope is a dot separated list of identifiers that specify the context of the token", e.g. `keyword.operator.arithmetic.js`; the command "Developer: Inspect Editor Tokens and Scopes" shows them [S100]. TextMate's naming rules: root groups comment, constant, entity, invalid, keyword, markup, meta, storage, string, support, variable, with names such as `keyword.control`, `keyword.operator`, `entity.name.function`, `entity.name.type`, `storage.type`, `support.function`, `variable.parameter`, `variable.language`, `constant.numeric`; and "Put the language name last in the name" [S101]. So a rule can target one language by the scope's last part (e.g. `keyword.control.python`), as far as the grammars follow that rule (**UNVERIFIED** per grammar).
- **Lezer highlight tags** (what CodeMirror's parsers can tell apart). `@lezer/highlight` 1.2.5 defines the tags comment, lineComment, blockComment, docComment, name, variableName, typeName, tagName, propertyName, attributeName, className, labelName, namespace, macroName, literal, string, docString, character, attributeValue, number, integer, float, bool, regexp, escape, color, url, keyword, self, null, atom, unit, modifier, operatorKeyword, controlKeyword, definitionKeyword, moduleKeyword, operator, derefOperator ("An operator that dereferences something"), arithmeticOperator, logicOperator, bitwiseOperator, compareOperator, updateOperator, definitionOperator, typeOperator, controlOperator, punctuation, separator, bracket, angleBracket, squareBracket, paren, brace, content, heading, list, quote, emphasis, strong, link, monospace, strikethrough, inserted, deleted, changed, invalid, meta, documentMeta, annotation, processingInstruction; and the modifiers `definition` ("a given element is being defined"), `constant`, `function` ("being called or defined as a function"), `standard` ("belong to the language's standard environment"), `local` and `special` [S103]. The reference page [S102] loaded but its highlight section was beyond the part read, so the tag facts rest on the package's own declarations [S103]. Which tags each language's parser actually emits is **UNVERIFIED** (per grammar).

**Key design decisions.**

1. **Categories (TH-04).** About 30 categories chosen from the Lezer tags and modifiers [S103], each falling back to a broader one, e.g.: comment, doc comment; keyword, control keyword, definition keyword, modifier, module keyword, operator keyword, self/this, atom (true, false, null); string, escape, regexp, number; type, primitive type (`standard(typeName)`), class, namespace; variable, variable defined (`definition(variableName)`), constant (`constant(variableName)`), property, function defined (`definition(function(variableName))`), function called (`function(variableName)`), method (`function(propertyName)`); operator, member-access operator (`derefOperator`), punctuation, brackets; tag, attribute; meta/annotation, heading, link, invalid. The final list is fixed in the task after checking which tags the bundled languages emit; a category that a language never emits is simply unused there.
2. **Per language.** A palette's exception applies to the documents of one language id (the registry's); in VS Code terms this matches a semantic selector `:language` [S99] or the scope's language suffix [S101].
3. **File format.** Our own JSON (name, light and dark colors per category, per-language exceptions), versioned; import also reads a VS Code color theme's `tokenColors` [S52] (and `semanticTokenColors` [S99] when present) through the theme engine's scope table, as syntax colors only.
4. **Theme adjustments.** Saving a palette as the adjustments of one theme family mirrors VS Code's per-theme blocks [S98]; how they are stored is decided in the task.

**Sources.** S52, S98–S103.

---

## Sources

S1–S69 were retrieved on 2026-12-04, S70–S81 on 2026-12-05, S82–S97 on 2026-12-12 and S98–S103 on 2026-12-13. "No content" means the page answered but rendered no readable text; it is listed for transparency, and no claim rests on it.

| ID | URL | Used for |
| --- | --- | --- |
| S1 | https://v2.tauri.app/start/ | Tauri overview, <600 KB minimal app |
| S2 | https://v2.tauri.app/reference/webview-versions/ | Webview per OS |
| S3 | https://v2.tauri.app/distribute/windows-installer/ | WebView2 install modes |
| S4 | https://v2.tauri.app/distribute/appimage/ | AppImage, GLIBC baseline, PATH note |
| S5 | https://v2.tauri.app/concept/inter-process-communication/ | Commands and events |
| S6 | https://v2.tauri.app/security/capabilities/ | Capabilities model |
| S7 | https://github.com/tauri-apps/tauri/releases | tauri v2.13.0 |
| S8 | https://www.electronjs.org/ , https://www.electronjs.org/docs/latest/tutorial/performance | Electron composition, perf guidance |
| S9 | https://docs.flutter.dev/platform-integration/desktop | Flutter desktop |
| S10 | https://www.qt.io/licensing/ | Qt licensing |
| S11 | https://github.com/emilk/egui | egui |
| S12 | https://github.com/iced-rs/iced | iced |
| S13 | https://github.com/Elanis/web-to-desktop-framework-comparison | Size/RAM/start measurements |
| S14 | https://codemirror.net/ | CM6 features, license |
| S15 | https://codemirror.net/docs/guide/ | CM6 architecture, viewport rendering |
| S16 | https://codemirror.net/examples/million/ | Huge documents |
| S17 | https://codemirror.net/examples/translate/ | Phrases i18n |
| S18 | https://github.com/codemirror/language-data | Language metadata (archived, moved) |
| S19 | https://github.com/codemirror/legacy-modes | Legacy stream modes |
| S20 | https://github.com/microsoft/monaco-editor | Monaco |
| S21 | https://github.com/ajaxorg/ace | Ace |
| S22 | https://codemirror.net/docs/ref/ | Autocomplete API, LanguageDescription |
| S23 | https://codemirror.net/examples/styling/ | Theming |
| S24 | https://github.com/codemirror/merge | Merge view |
| S25 | https://lezer.codemirror.net/ | Lezer |
| S26 | https://tree-sitter.github.io/tree-sitter/ | tree-sitter |
| S27 | https://macromates.com/manual/en/language_grammars | TextMate grammars |
| S28 | https://shiki.style/ , https://shiki.style/languages | Shiki |
| S29 | https://github.com/github-linguist/linguist , …/lib/linguist/languages.yml | Linguist detection data |
| S30 | https://github.com/microsoft/vscode-languagedetection | ML detection |
| S31 | https://highlightjs.org/ | highlight.js auto-detect |
| S32 | https://code.visualstudio.com/docs/languages/identifiers | Language identifiers |
| S33 | https://github.com/xtermjs/xterm.js | xterm.js |
| S34 | https://xtermjs.org/docs/guides/flowcontrol/ | Flow control |
| S35 | https://docs.rs/portable-pty/latest/portable_pty/ | portable-pty 0.9.0 |
| S36 | https://github.com/microsoft/node-pty | node-pty, ConPTY 1809+ |
| S37 | https://learn.microsoft.com/en-us/windows/console/creating-a-pseudoconsole-session | ConPTY API |
| S38 | https://docs.rs/notify/latest/notify/ | notify 9.0.0 |
| S39 | https://v2.tauri.app/plugin/file-system/ | Tauri fs plugin |
| S40 | https://code.visualstudio.com/docs/editing/workspaces/multi-root-workspaces | Multi-root workspaces |
| S41 | https://code.visualstudio.com/docs/terminal/basics , https://code.visualstudio.com/docs/terminal/profiles | Terminal profiles |
| S42 | https://github.com/tauri-apps/plugins-workspace | Tauri plugins list |
| S43 | https://github.com/microsoft/node-jsonc-parser | jsonc-parser |
| S44 | https://eemeli.org/yaml/ | yaml (ISC) |
| S45 | https://github.com/lezer-parser/xml | Lezer XML |
| S46 | https://github.com/lezer-parser/json | Lezer JSON |
| S47 | https://prettier.io/docs/browser | Prettier standalone |
| S48 | https://prettier.io/docs/options , https://prettier.io/docs/ | Prettier options, languages |
| S49 | https://editorconfig.org/ | EditorConfig |
| S50 | https://dprint.dev/ | dprint |
| S51 | https://code.visualstudio.com/api/extension-guides/color-theme | VS Code theme JSON |
| S52 | https://code.visualstudio.com/api/references/theme-color | Workbench color IDs |
| S53 | https://m3.material.io/styles/color/system/overview | No content (JS-rendered) |
| S54 | https://developer.apple.com/design/human-interface-guidelines/color | No content (JS-rendered) |
| S55 | https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Date | Date range |
| S56 | https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Temporal | Temporal |
| S57 | https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/DateTimeFormat/DateTimeFormat | timeZone option |
| S58 | https://www.iana.org/time-zones | tz 2026f |
| S59 | https://github.com/kpdecker/jsdiff | jsdiff |
| S60 | https://github.com/benjamine/jsondiffpatch | jsondiffpatch |
| S61 | https://datatracker.ietf.org/doc/html/rfc6902 | JSON Patch |
| S62 | https://www.rfc-editor.org/rfc/rfc8785 | JCS |
| S63 | https://www.w3.org/TR/xml-c14n11/ | Canonical XML 1.1 |
| S64 | https://code.visualstudio.com/docs/editing/codebasics | Baseline editing features |
| S65 | https://code.visualstudio.com/docs/getstarted/userinterface | Layout |
| S66 | https://docs.rs/encoding_rs/latest/encoding_rs/ | encoding_rs 0.8.44 |
| S67 | https://docs.rs/chardetng/latest/chardetng/ | chardetng 1.0.0 |
| S68 | https://code.visualstudio.com/docs/getstarted/settings | Settings layering |
| S69 | https://code.visualstudio.com/docs/editor/portable | Portable mode |
| S70 | https://github.com/npp-plugins/mimetools | Notepad++ MIME Tools plugin (GPL) |
| S71 | https://github.com/npp-plugins/converter | Notepad++ Converter plugin (GPL) |
| S72 | https://npp-user-manual.org/docs/editing/ | Notepad++ case conversion |
| S73 | https://npp-user-manual.org/docs/user-interface/ | Notepad++ Tools menu hashing |
| S74 | https://www.rfc-editor.org/rfc/rfc4648 | Base64, base64url, Base32, Base16 |
| S75 | https://developer.mozilla.org/en-US/docs/Glossary/Base64 | `btoa` Unicode limits |
| S76 | https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Uint8Array/fromBase64 | `Uint8Array.fromBase64` |
| S77 | https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/encodeURIComponent | URL percent-encoding |
| S78 | https://v2.tauri.app/plugin/logging/ | Tauri 2 logging plugin guide |
| S79 | https://docs.rs/tauri-plugin-log/latest/tauri_plugin_log/ | tauri-plugin-log 2.10.2 API |
| S80 | https://github.com/tauri-apps/plugins-workspace/tree/v2/plugins/log | Log plugin licence and platforms |
| S81 | https://docs.rs/log/latest/log/ | log crate 0.4.35 |
| S82 | https://docs.rs/gix/latest/gix/ | gix 0.91.0 API: status, revwalk, caveats |
| S83 | https://github.com/GitoxideLabs/gitoxide | gitoxide: pure Rust git, Apache-2.0/MIT, crate maturity tiers |
| S84 | https://docs.rs/git2/latest/git2/ | git2 0.21.0: libgit2 bindings, statuses, revwalk |
| S85 | https://docs.rs/keyring/latest/keyring/ | keyring 4.2.0: v1 and cli modes, keyring-core advice |
| S86 | https://docs.rs/crate/keyring/latest/features | keyring 4.2.0 feature flags and store crates |
| S87 | https://github.com/open-source-cooperative/keyring-rs | keyring-rs: license, native stores per OS |
| S88 | https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps | GitHub OAuth device flow |
| S89 | https://docs.github.com/en/rest/commits/commits | GitHub REST: list commits |
| S90 | https://docs.gitlab.com/api/oauth2/ | GitLab OAuth 2.0: device grant, PKCE |
| S91 | https://docs.gitlab.com/api/commits/ | GitLab REST: list repository commits |
| S92 | https://platform.claude.com/docs/en/api/messages | Claude Messages API reference |
| S93 | https://code.claude.com/docs/en/overview | Claude Code overview and installation |
| S94 | https://github.com/vscode-icons/vscode-icons | vscode-icons: MIT code, CC BY-SA 4.0 icons |
| S95 | https://github.com/material-extensions/vscode-material-icon-theme | Material Icon Theme: MIT, icon sources |
| S96 | https://github.com/jesseweed/seti-ui | Seti UI: MIT |
| S97 | https://github.com/microsoft/vscode-codicons | Codicons: MIT code, CC BY 4.0 content, trademarks |
| S98 | https://code.visualstudio.com/docs/configure/themes | VS Code: editor.tokenColorCustomizations, per-theme blocks and wildcards, editor.semanticTokenColorCustomizations |
| S99 | https://code.visualstudio.com/api/language-extensions/semantic-highlight-guide | VS Code semantic token types, modifiers, selector with language, semanticTokenColors, fallback scopes |
| S100 | https://code.visualstudio.com/api/language-extensions/syntax-highlight-guide | TextMate scopes in VS Code, the scope inspector |
| S101 | https://macromates.com/manual/en/language_grammars | TextMate scope naming conventions, the language name last |
| S102 | https://lezer.codemirror.net/docs/ref/#highlight.tags | Lezer reference (loaded; its highlight section was beyond the part read, no claim rests on it alone) |
| S103 | https://unpkg.com/@lezer/highlight@1.2.5/dist/index.d.ts | @lezer/highlight 1.2.5 tags and modifiers with their descriptions (read from the same files installed by npm in this repository) |

Attempted but not retrieved (HTTP 403), so not cited: `https://www.npmjs.com/package/@codemirror/view`, `https://www.npmjs.com/package/monaco-editor`, `https://www.npmjs.com/package/fast-xml-parser`. On 2026-12-05, `https://npp-user-manual.org/docs/other-tools/` returned HTTP 404 and is not cited.
