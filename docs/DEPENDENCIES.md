# Dependencies

Every direct dependency of Semola Code, with the exact version in use and its license. Versions come from `package-lock.json` and `src-tauri/Cargo.lock` (both committed); licenses come from each package's own manifest (`node_modules/<name>/package.json`, `cargo metadata`).

Rules (project-context.md, ROADMAP §Quality gates):

- Front-end packages are pinned to exact versions in `package.json`.
- Crates are resolved exactly by the committed `Cargo.lock`. `tauri` and `tauri-build` are also pinned with `=` in `Cargo.toml`.
- Adding a dependency is a HIGH-risk trigger: the task's plan names it, the owner approves it, and the task adds a row here with its license.

Last updated: 2026-12-05 by `m0-tauri-scaffold`.

## Toolchain

| Tool | Minimum | Why |
| --- | --- | --- |
| Node.js | 22.22.2 | `jsdom` 31 requires `^22.22.2`; `vitest` 5 requires `^22.12.0` (`engines` in `package.json`) |
| npm | the one shipped with Node | lockfile v3 |
| Rust | 1.94 | `rust-version` in `src-tauri/Cargo.toml`; `tauri-plugin-dialog` 2.9.0 requires 1.94 |

## Front end: runtime

| Package | Version | License | Purpose |
| --- | --- | --- | --- |
| `@tauri-apps/api` | 2.13.0 | Apache-2.0 OR MIT | JS bindings to the Tauri core (IPC, window) |
| `@tauri-apps/plugin-log` | 2.10.2 | MIT OR Apache-2.0 | JS side of the activity log (`log:default` capability) |
| `@codemirror/state` | 6.7.6 | MIT | Editor state, transactions, `EditorState.phrases` |
| `@codemirror/view` | 6.44.2 | MIT | Editor view, line numbers, active line, keymaps |
| `@codemirror/autocomplete` | 6.20.4 | MIT | Autocomplete (m1-autocomplete-basic): the list, its keys and its accessibility; also required by the language packages. Loaded with the first document |
| `@codemirror/commands` | 6.11.2 | MIT | Undo/redo history and the default keymap |
| `@codemirror/language` | 6.13.1 | MIT | Folding (fold gutter, fold service) and bracket matching |
| `@codemirror/search` | 6.7.3 | MIT | Search engine of the find box (`SearchQuery`: case, whole word, regex) and the occurrence commands; its only dependency, `crelt`, was already installed |
| `@codemirror/lang-javascript` | 6.2.5 | MIT | Syntax highlighting (m1-syntax-highlighting): JavaScript, TypeScript, JSX/TSX, loaded on first use |
| `@codemirror/lang-python` | 6.2.1 | MIT | Syntax highlighting (m1-syntax-highlighting): Python, loaded on first use |
| `@codemirror/lang-html` | 6.4.12 | MIT | Syntax highlighting (m1-syntax-highlighting): HTML, also for embedded-HTML templates (ASP.NET, EJS, ERB, JSP), loaded on first use |
| `@codemirror/lang-css` | 6.3.1 | MIT | Syntax highlighting (m1-syntax-highlighting): CSS, loaded on first use |
| `@codemirror/lang-json` | 6.0.2 | MIT | Syntax highlighting (m1-syntax-highlighting): JSON, loaded on first use |
| `@codemirror/lang-xml` | 6.1.0 | MIT | Syntax highlighting (m1-syntax-highlighting): XML, loaded on first use |
| `@codemirror/lang-markdown` | 6.5.3 | MIT | Syntax highlighting (m1-syntax-highlighting): Markdown, loaded on first use |
| `@codemirror/lang-cpp` | 6.0.3 | MIT | Syntax highlighting (m1-syntax-highlighting): C and C++, loaded on first use |
| `@codemirror/lang-java` | 6.0.3 | MIT | Syntax highlighting (m1-syntax-highlighting): Java, loaded on first use |
| `@codemirror/lang-rust` | 6.0.2 | MIT | Syntax highlighting (m1-syntax-highlighting): Rust, loaded on first use |
| `@codemirror/lang-sql` | 6.10.0 | MIT | Syntax highlighting (m1-syntax-highlighting): SQL dialects, loaded on first use |
| `@codemirror/lang-php` | 6.0.2 | MIT | Syntax highlighting (m1-syntax-highlighting): PHP, loaded on first use |
| `@codemirror/lang-yaml` | 6.1.3 | MIT | Syntax highlighting (m1-syntax-highlighting): YAML, loaded on first use |
| `@codemirror/lang-go` | 6.0.1 | MIT | Syntax highlighting (m1-syntax-highlighting): Go, loaded on first use |
| `@codemirror/lang-sass` | 6.0.2 | MIT | Syntax highlighting (m1-syntax-highlighting): Sass and SCSS, loaded on first use |
| `@codemirror/lang-less` | 6.0.2 | MIT | Syntax highlighting (m1-syntax-highlighting): Less, loaded on first use |
| `@codemirror/lang-vue` | 0.1.3 | MIT | Syntax highlighting (m1-syntax-highlighting): Vue single-file components, loaded on first use |
| `@codemirror/lang-wast` | 6.0.2 | MIT | Syntax highlighting (m1-syntax-highlighting): WebAssembly text, loaded on first use |
| `@codemirror/legacy-modes` | 6.5.5 | MIT | Syntax highlighting of the other languages with a CodeMirror mode (stream modes ported from CodeMirror 5), each mode loaded on first use |
| `@lezer/highlight` | 1.2.5 | MIT | The highlight tags the syntax colors map to (`src/lib/editor/syntax.ts`); also required by `@codemirror/language` (range `^1.0.0`). Upgrade it by changing the pin, together with the CodeMirror packages and within the range they accept, so that one copy stays installed (`npm ls @lezer/highlight`) |
| `@xterm/xterm` | 6.0.0 | MIT | The integrated terminal's emulator (m1-terminal-panel), DOM renderer; loaded with its addons on the first show of the terminal, not at start |
| `@xterm/addon-fit` | 0.11.0 | MIT | Fits the terminal to the panel's size |
| `@xterm/addon-search` | 0.16.0 | MIT | Find in the terminal (the find bar) |
| `@xterm/addon-web-links` | 0.12.0 | MIT | Clickable links, opened in the browser through Rust's `open_url` (http and https only) |
| `@xterm/addon-unicode11` | 0.9.0 | MIT | Unicode 11 widths (emoji, wide characters); needs `allowProposedApi` |

The CodeMirror packages bring these transitive packages, all MIT: `@codemirror/lint` 6.9.8 (required by some language packages, not used by the editor yet), `@codemirror/streamparser` 6.0.0, `@lezer/common` 1.5.7, `@lezer/lr` 1.4.13, the parsers `@lezer/cpp` 1.1.6, `@lezer/css` 1.3.9, `@lezer/go` 1.0.3, `@lezer/html` 1.3.14, `@lezer/java` 1.2.4, `@lezer/javascript` 1.5.8, `@lezer/json` 1.0.3, `@lezer/markdown` 1.8.3, `@lezer/php` 1.0.6, `@lezer/python` 1.1.22, `@lezer/rust` 1.0.3, `@lezer/sass` 1.1.0, `@lezer/xml` 1.0.7, `@lezer/yaml` 1.0.4, `@marijn/find-cluster-break` 1.0.4, `crelt` 1.0.7, `style-mod` 4.1.5, `w3c-keyname` 2.2.8. One copy each of `@codemirror/state`, `view` and `language` is installed. The `codemirror` meta package and `@codemirror/language-data` are not used: the language packages are imported one by one from the registry's loader (m1-syntax-highlighting).

## Front end: data

| Data | Version | License | Purpose |
| --- | --- | --- | --- |
| GitHub Linguist `languages.yml`, `heuristics.yml`, `popular.yml` | v9.8.2, commit `ebda35ed17a8c60935e25f0a9845507b1417e479` | MIT (Copyright (c) 2017 GitHub, Inc.) | The language registry `src/lib/languages/registry.json` (m1-language-registry): languages with their extensions, filenames and interpreters, and the heuristics for ambiguous extensions translated to JavaScript. Generated by `scripts/languages/generate.py` (development only; reading YAML needs PyYAML, which is not a project dependency) and committed; not a package, nothing is installed |

The file and folder icons (`src/lib/ui/FileIcon.svelte`, m1-file-icons) are drawn for Semola Code and are part of its source: no icon set is bundled.

## Front end: development

| Package | Version | License | Purpose |
| --- | --- | --- | --- |
| `@tauri-apps/cli` | 2.13.0 | Apache-2.0 OR MIT | `tauri dev`, `tauri build`, `tauri icon` |
| `svelte` | 5.60.2 | MIT | UI framework (compiled into the bundle) |
| `@sveltejs/vite-plugin-svelte` | 7.3.3 | MIT | Svelte support in Vite |
| `vite` | 8.4.1 | MIT | Dev server and bundler |
| `typescript` | 6.0.3 | Apache-2.0 | Type checking (7.x is not yet supported by typescript-eslint and svelte-check) |
| `svelte-check` | 4.7.9 | MIT | Type checking of `.svelte` files |
| `eslint` | 10.16.0 | MIT | Linter |
| `@eslint/js` | 10.0.1 | MIT | ESLint recommended rules |
| `typescript-eslint` | 8.74.0 | MIT | ESLint rules and parser for TypeScript |
| `eslint-plugin-svelte` | 3.24.1 | MIT | ESLint rules for Svelte |
| `svelte-eslint-parser` | 1.13.0 | MIT | ESLint parser for Svelte |
| `globals` | 17.15.0 | MIT | Browser and Node global names for ESLint |
| `prettier` | 3.10.2 | MIT | Formatter |
| `prettier-plugin-svelte` | 4.2.0 | MIT | Prettier support for Svelte |
| `vitest` | 5.1.2 | MIT | Unit tests |
| `jsdom` | 31.0.1 | MIT | Simulated DOM for unit tests |

## Rust (`src-tauri`)

`src-tauri` is a Cargo workspace (docs/ARCHITECTURE.md). The workspace crate `semola-core` (`src-tauri/crates/core`, the core layer) uses `serde`, `serde_json`, `log`, `regex`, `sha2`, `encoding_rs` and `chardetng` at the versions below, and no Tauri crate; the app depends on it by path. The BE4FE crates (`src-tauri/crates/`, A3) depend on `semola-core` and on these crates of the table, at the same versions: `semola-files` on `serde` and `encoding_rs`; `semola-workspace` on `serde` and `serde_json`; `semola-settings` on `serde_json`; `semola-dialogs` on `serde`, `serde_json`, `tauri` and `tauri-plugin-dialog`; `semola-logs` on `serde` and `serde_json`; `semola-watch` (m1-file-watching) on `serde`, `notify` and `notify-debouncer-full`, and on `semola-core` only in its tests; `semola-pty` (m1-terminal-backend) on `serde` and `portable-pty`, with `serde_json` in its tests. Each has an optional `ts-rs` behind its `bindings` feature, which only the app's dev-dependencies enable. Their tests also use `serde_json` (`semola-files`) and `log` (`semola-logs`). The table lists the app's direct dependencies.

| Crate | Version | Kind | License | Purpose |
| --- | --- | --- | --- | --- |
| `tauri` | 2.13.0 | normal | Apache-2.0 OR MIT | Application shell, windows, IPC; as a dev-dependency also with the `test` feature (mock runtime for the contract test) |
| `ts-rs` | 12.0.1 | dev (and the `bindings` feature of `semola-core` and of each BE4FE crate) | MIT | Renders the IPC types as TypeScript for `src/lib/ipc/generated/` (bindings test); not in a release build. Chosen over `specta` (release candidate, needs Rust 1.95) |
| `serde` | 1.0.229 | normal | MIT OR Apache-2.0 | (De)serialization for IPC payloads |
| `serde_json` | 1.0.154 | normal | MIT OR Apache-2.0 | JSON for IPC and config; used by the config test |
| `tauri-plugin-log` | 2.10.2 | normal | Apache-2.0 OR MIT | Activity log: file target in `<data>/logs/`, size rotation, JS bridge |
| `log` | 0.4.35 | normal | MIT OR Apache-2.0 | Logging facade used by the app's own events |
| `regex` | 1.13.2 | normal | MIT OR Apache-2.0 | Redaction of secrets in log lines; linear-time matching on any input |
| `sha2` | 0.11.3 | normal | MIT OR Apache-2.0 | SHA-256 of content above the 1 MB log cap |
| `tauri-plugin-dialog` | 2.9.0 | normal | Apache-2.0 OR MIT | Native Open/Save and question dialogs, opened from Rust only (the web view has no dialog permission); `default-features = false, features = ["xdg-portal"]`: the desktop portal on Linux, not GTK (in the app and in `semola-dialogs`) |
| `tauri-plugin-opener` | 2.7.3 | normal | Apache-2.0 OR MIT | Opens `<data>/logs` in the OS file manager, from the `open_logs_folder` Rust command only (the web view has no opener permission) |
| `encoding_rs` | 0.8.44 | normal | (Apache-2.0 OR MIT) AND BSD-3-Clause | Decoding and encoding of the WHATWG encodings (`semola-core` `encoding`, `semola-files`); the BSD-3-Clause part covers the WHATWG index data |
| `chardetng` | 1.0.0 | normal | Apache-2.0 OR MIT | Guesses the encoding of files that are not UTF-8 |
| `notify` | 9.0.0 | normal (`semola-watch`) | CC0-1.0 | File-system events: inotify on Linux, FSEvents on macOS, ReadDirectoryChanges on Windows, and `PollWatcher` as the fallback (m1-file-watching) |
| `notify-debouncer-full` | 0.8.0 | normal (`semola-watch`) | MIT OR Apache-2.0 | Groups `notify`'s events into one batch per 300 ms and pairs renames; default features (`macos_fsevent`); used with `NoCache`, so no file-ID scan of the folders |
| `portable-pty` | 0.9.0 | normal (`semola-pty`) | MIT | Pseudo-terminals for the integrated terminal: ConPTY on Windows 10 1809+, the system PTY on macOS and Linux (part of wezterm; m1-terminal-backend). It brings 26 crates, all under MIT, Apache-2.0, BSD-2-Clause or Unicode-3.0 terms: anyhow, bitflags, cfg-if, downcast-rs, filedescriptor, lazy_static, libc, log, nix 0.28, serial2, shared_library, shell-words, thiserror, winapi, windows-sys, winreg and their macro crates |
| `tauri-build` | 2.8.0 | build | Apache-2.0 OR MIT | Build script: context, capabilities, icons |

## Python tooling (not shipped)

Used by scripts in `scripts/` and by CI jobs only; nothing here is part of the app.

| Package | Version | License | Purpose |
| --- | --- | --- | --- |
| `psutil` | 7.2.2 | BSD-3-Clause | `scripts/perf/measure.py`: resident memory of the app's process tree (`npm run perf:check`) |
| `jsonschema` | 4.26.0 | MIT | `skills/agent-workflow/validate_handoff.py` (CI job `handoffs`) |

Transitive dependencies are not listed, except those added by `tauri-plugin-dialog`: `rfd` 0.18.0 (MIT; native dialogs; on Linux the desktop-portal back end since xdg-portal-dialogs, with `zenity` for the questions), with the crates its `xdg-portal` and `wayland` features add: `pollster` 1.0.3 (MIT OR Apache-2.0), `wayland-backend` 0.3.17, `wayland-client` 0.31.15, `wayland-protocols` 0.32.13, `wayland-scanner` 0.31.11, `wayland-sys` 0.31.11, `dlib` 0.5.3 and `quick-xml` 0.41.0 (MIT), `downcast-rs` 1.2.1 and `scoped-tls` 1.0.1 (MIT/Apache-2.0), `libloading` 0.8.9 (ISC); `tauri-plugin-fs` 2.8.0 (Apache-2.0 OR MIT; only its `FilePath` type is used, the fs plugin is not registered and has no permission) and `objc2-uniform-type-identifiers` 0.3.2 (Zlib OR Apache-2.0 OR MIT; macOS only), those added by `chardetng`: `core_detect` 1.0.0 (MIT/Apache-2.0), `multiversion_no_op` 1.0.0 (Apache-2.0 OR MIT) and `simdutf8` 0.1.5 (MIT OR Apache-2.0), and those added by `tauri-plugin-opener` (36 crates including the plugin, all MIT, Apache-2.0 OR MIT, or Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT): `open` 5.4.5 (MIT; starts the OS opener), `zbus` 5.19.0 with `zbus_macros`, `zbus_names`, `zvariant`, `zvariant_derive`, `zvariant_utils`, `zcheapstr` and `endi` (MIT; D-Bus on Linux, used by the plugin's reveal-in-folder function), the async runtime crates they need (`async-broadcast`, `async-executor`, `async-io`, `async-lock`, `async-process`, `async-recursion`, `async-signal`, `async-task`, `async-trait`, `blocking`, `futures-lite`, `piper`, `polling`, `ordered-stream`, `signal-hook-registry`, `enumflags2`, `enumflags2_derive`, `tracing-attributes`), and `rustix`, `linux-raw-sys`, `errno`, `hermit-abi`, `uds_windows`, `tempfile`, `is-docker`, `is-wsl`. All licenses above are permissive and compatible with the project's MIT license.
