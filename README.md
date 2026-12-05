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
