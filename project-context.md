# Project Context: Semola Code

Semola Code is a portable, cross-platform (Windows/macOS/Linux), lightweight code and text editor
with a VS Code/Xcode-like workbench. Specification: `docs/FEATURES.md`. Stack: `docs/STACK_DECISION.md`.
Backlog: `docs/ROADMAP.md`.

Keep this file short. It holds durable architecture and non-negotiable boundaries. Role procedures
belong in `agents/`, `instructions/` and `skills/`.

## Architecture

- Agent workflow: Promptizer → Prompter → Planner → Executor. Handoffs are **manual only**: no agent
  invokes another agent or session automatically. The MCP Agent is optional; the user invokes it,
  and it supplies external evidence only.
- Canonical handoffs are versioned JSON envelopes (`skills/agent-workflow/handoff.schema.json`),
  stored under `WORKFLOW_HANDOFFS/<task-slug>/`. Markdown files are the human review view.
  Human approval binds to the exact plan revision, never to an AI assertion.
- One Executor invocation runs one approved atomic step and its check.
- Application stack (proposed in ADR-0001, confirmed by M0): Tauri 2 (Rust backend) + TypeScript
  (Svelte) UI + CodeMirror 6 + xterm.js + portable-pty.

## Repository Conventions

- Agents: `agents/*.agent.md`. Scoped instructions: `instructions/*.instructions.md`.
  Skills: `skills/*/SKILL.md`, loaded only when relevant.
- Template reference docs: `agent-workflow-docs/`. Reference only; the copies at the repository root
  are authoritative.
- Product docs: `docs/`. Audit trail: `WORKFLOW_HANDOFFS/<task-slug>/`, committed and never ignored.
- Git:
  - Conventional Commits, enforced by `.githooks/commit-msg` (`git config core.hooksPath .githooks`).
  - Only no-reply emails, enforced by `.githooks/pre-push`.
  - Branches `feat/<slug>`, `fix/<slug>`, `chore/<slug>`; PR with squash into `main`.
  - Details: `CONTRIBUTING.md`.
- Workflow validator: Python ≥ 3.11 + `jsonschema` ≥ 4.23 in a git-ignored `.venv`:
  `.venv/bin/python skills/agent-workflow/validate_handoff.py <handoff.json> --check-files`.

## Safety and Preservation

- Protect secrets and personal data. Commit identities use only `*@users.noreply.github.com`.
  Never commit `.env`, keys or tokens.
- No production writes, releases, deployments, force-pushes or history rewrites without explicit
  owner authorization.
- **Protected paths:** `.githooks/`, `skills/`, `agents/`, `instructions/`. The Executor does not
  modify them unless the approved plan's scope names them explicitly. Required check after any
  change to them:
  - `.venv/bin/python skills/agent-workflow/validate_handoff.py skills/agent-workflow/handoff.example.json --check-files`
  - `python3 skills/change-assurance/test_certify_change.py`
  - `bash -n .githooks/commit-msg .githooks/pre-push`
- **HIGH-risk approvers** (see `skills/approval-gate/SKILL.md`): none listed; one human
  acknowledges each trigger. Project-specific HIGH-risk candidates, in addition to the skill's
  triggers: new runtime dependencies, cross-platform packaging/release, terminal/PTY and process
  spawning, file-system writes outside the app data dir.
- Fixes, change requests and evolutions on delivered work follow `skills/change-assurance/SKILL.md`.
  They are never absorbed into a new feature task.
- **Regression suite commands** (baseline/post runs for change assurance), from the repository
  root, in this order; each must exit 0:

  ```sh
  npm ci
  npm run verify
  .venv/bin/python -m unittest discover -s scripts/ci -p 'test_*.py'
  .venv/bin/python -m unittest discover -s scripts/release -p 'test_*.py'
  .venv/bin/python -m unittest discover -s scripts/perf -p 'test_*.py'
  .venv/bin/python skills/agent-workflow/validate_handoff.py skills/agent-workflow/handoff.example.json --check-files
  npm run tauri build -- --no-bundle && npm run perf:check -- -- src-tauri/target/release/semola-code
  ```

  The perf check needs psutil 7.2.2 for `python3` and opens the app window five times. It is
  warn-only until `docs/PERFORMANCE.md` lists three within-budget CI runs, so compare its numbers
  between the baseline and post runs, not only its exit code. No E2E suite exists yet: add
  `npm run test:e2e` here when the E2E task lands.
- Keep behavior and data formats (settings, workspace, theme and formatting-rules files) unchanged
  unless explicitly approved.

## Verification

- Use the narrowest existing deterministic check for each step. Mark each criterion PASS, FAIL
  or BLOCKED with evidence. Never report an unverified result as complete.
- Validate every handoff JSON with `validate_handoff.py --check-files`. Before an Executor edits
  anything, run `--require-approved-plan` on the approved snapshot.
- Docs that cite external facts cite only retrieved sources and mark the rest **UNVERIFIED**.
- Performance claims (cold start, idle RAM, binary size) come from measurement only.
