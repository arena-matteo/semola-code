# Semola Code

A portable, cross-platform, lightweight code and text editor for Windows, macOS and Linux.
No installer and no admin rights: settings live next to the executable. The layout follows
VS Code and Xcode: left sidebar, tabbed editor, bottom panel, status bar.

## Status

Pre-alpha, milestone M0 (skeleton). The Tauri 2 + Svelte + TypeScript scaffold opens an empty
workbench window; editor features arrive with the next roadmap tasks.

- Knowledge base: [docs/KNOWLEDGE_BASE.md](docs/KNOWLEDGE_BASE.md)
- Feature specification: [docs/FEATURES.md](docs/FEATURES.md)
- Stack decision (ADR-0001): [docs/STACK_DECISION.md](docs/STACK_DECISION.md)
- Roadmap: [docs/ROADMAP.md](docs/ROADMAP.md)
- Dependencies and licenses: [docs/DEPENDENCIES.md](docs/DEPENDENCIES.md)

## Stack

Tauri 2 (Rust backend, system webview), Svelte 5 with TypeScript, built by Vite. Planned for the
next milestones: CodeMirror 6, xterm.js and portable-pty. See ADR-0001.

## Development

Prerequisites: Node.js ≥ 22.22.2, Rust ≥ 1.92, and the
[Tauri system prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS
(on Linux, the WebKitGTK 4.1 development packages).

```sh
npm ci              # install the exact locked front-end dependencies
npm run tauri dev   # run the app with hot reload
npm run verify      # every quality gate: lint, format, types, Vitest, cargo fmt, clippy, cargo test
npm run build       # build the front end into dist/
```

Single gates: `npm run lint`, `npm run format:check`, `npm run typecheck`,
`npm run test -- --run`, `cargo test --manifest-path src-tauri/Cargo.toml`.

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

## How work is done here

Work runs through the agent workflow in [`agents/`](agents/), [`skills/`](skills/) and
[`instructions/`](instructions/):
Promptizer → Prompter → Planner → Executor, with manual handoffs only.

- Project rules: [project-context.md](project-context.md)
- Template guide: [agent-workflow-docs/QUICKSTART.md](agent-workflow-docs/QUICKSTART.md)
- Audit trail per task: `WORKFLOW_HANDOFFS/<task-slug>/`
- Contribution rules (commits, branches, hooks): [CONTRIBUTING.md](CONTRIBUTING.md)

Validate a handoff (needs Python ≥ 3.11 and `jsonschema` ≥ 4.23; a local `.venv` is ignored by git):

```sh
python -m venv .venv && .venv/bin/pip install "jsonschema>=4.23.0"
.venv/bin/python skills/agent-workflow/validate_handoff.py WORKFLOW_HANDOFFS/<task-slug>/plan.r1.approved.json --check-files --require-approved-plan
```

## License

[MIT](LICENSE)
