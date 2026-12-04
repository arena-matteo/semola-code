# Semola Code

A portable, cross-platform, lightweight code and text editor for Windows, macOS and Linux.
No installer and no admin rights: settings live next to the executable. The layout follows
VS Code and Xcode: left sidebar, tabbed editor, bottom panel, status bar.

## Status

Pre-alpha: design phase. No application code yet.

- Knowledge base: [docs/KNOWLEDGE_BASE.md](docs/KNOWLEDGE_BASE.md)
- Feature specification: [docs/FEATURES.md](docs/FEATURES.md)
- Stack decision (ADR-0001): [docs/STACK_DECISION.md](docs/STACK_DECISION.md)

## Stack

Proposed, pending the M0 skeleton spike: Tauri 2, TypeScript (Svelte), CodeMirror 6,
xterm.js and portable-pty. See ADR-0001.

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
