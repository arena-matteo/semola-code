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
- Method version: agent-workflow **2.2.1** (`.agent-workflow/install.json`; upgraded from 1.5.2 by
  `agent-workflow-2-upgrade`, from 2.0.0 by `agent-workflow-2-1`,
  from 2.1.0 by `agent-workflow-2-2-1`). Canonical handoffs are versioned JSON envelopes stored under
  `WORKFLOW_HANDOFFS/<task-slug>/`: schema 2.0 (`skills/agent-workflow/handoff.schema.v2.json`) for new
  artifacts, started from `skills/agent-workflow/templates/`; schema 1.0 artifacts (frozen
  `handoff.schema.json`) stay valid and mixed chains validate. Markdown files are the human review view.
  Human approval binds to the exact plan revision, never to an AI assertion; in schema 2.0 it is also
  bound to the plan content (digest).
- One Executor invocation runs one approved atomic step and its check.
- Application stack (proposed in ADR-0001, confirmed by M0): Tauri 2 (Rust backend) + TypeScript
  (Svelte) UI + CodeMirror 6 + xterm.js + portable-pty.
- **Module architecture** (ADR-0002, [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), since
  `arch-module-boundaries`): layers FE (shell → features → platform) → gateway → lib-BE4FE → core, dependencies
  only downwards; a feature never imports another feature; BE4FE modules never call each other and communicate
  only through the core (Session state, core traits, core events); only `src/lib/ipc` talks to the back end.
  `npm run check:layers` (in `npm run verify`) enforces it against `docs/architecture/layers.json`; the baseline
  `docs/architecture/baseline.json` may only shrink. Changes to the core, the IPC contract, `layers.json` or the
  baseline need the owner's approval in a plan.
- **Commands** (since `m1-command-palette`): every user action registers a command: id in VS Code
  style, title and category as i18n keys in the owning module's `contributions/commands.json`
  (today the shell's `src/app/contributions/workbench/`), handler and `when` in the area module
  of `src/app/commands/` (A4). Its default key, if any, goes in the same module's
  `contributions/keymap.json`, never in a hand-written key handler; settings and texts go in that
  module's `contributions/settings.json` and `locales/{en,it}.json`. Update
  `src/app/contributions/reference/` in the same change. The keymap tests must stay free of
  duplicate keys and of clashes with CodeMirror's keymaps.

## Repository Conventions

- Agents: `agents/*.agent.md`. Scoped instructions: `instructions/*.instructions.md`.
  Skills: `skills/*/SKILL.md`, loaded only when relevant.
- Template reference docs: `agent-workflow-docs/`. Reference only; the copies at the repository root
  are authoritative.
- Product docs: `docs/`. Audit trail: `WORKFLOW_HANDOFFS/<task-slug>/`, committed and never ignored.
- Git:
  - Conventional Commits, enforced by `.githooks/commit-msg` (`git config core.hooksPath .githooks`).
  - Only no-reply emails, enforced by `.githooks/pre-push`.
  - `main` = PROD, `env/dev` = SYST TEST (default branch). Branches `feat/<slug>`, `fix/<slug>`, `chore/<slug>`
    from `env/dev`, PR with squash into `env/dev`; promotion `env/dev` → `main` by a merge-commit PR. Right
    before the merge, `.venv/bin/python skills/independent-review/check_review.py pending` must exit 0 on the head
    commit of that PR, with nothing uncommitted (again if `env/dev` moves). No hotfixes from `main` for now: an
    urgent fix takes the same path (why, and what if one is needed: Branches in `CONTRIBUTING.md`);
    `.venv/bin/python scripts/ci/check_sonarqube.py <full sha of origin/env/dev>` must exit 0 too (CI job
    `sonarqube`): gate `OK` on that exact commit and a reason, decided by the owner, for every open finding
    (`scripts/ci/sonarqube_reasons.json`; a real defect is fixed, never excused);
    every file is merged in the form that the review read (CI job `reviewed-files`, repeated by hand right before
    the merge: Branches in `CONTRIBUTING.md`); no direct pushes to either (`.githooks/pre-push`).
  - Every task, fix or change PR gets a code review before the merge (`/code-review` or an equivalent
    independent review), before the owner's own check: confirmed serious findings are reported to the owner and
    fixed first, or deferred by the owner as below. Every plan has this step, also at LOW risk: stricter than the method. Promotions are excluded (rule 7 of
    `CONTRIBUTING.md`). Plans written since method 2.1.0 record it with
    `skills/independent-review/check_review.py` (`skills/independent-review/SKILL.md`):
    - reviewer: `/code-review`, with the files of the round as explicit targets (never its default comparison);
      it runs apart from the session that wrote the work; this rule of the
      owner lets the Executor start it. Otherwise a fresh session or a person, started by the owner;
    - an important finding is fixed, or rejected with a reason; here it is never settled as `accepted`, and
      no file is accepted without a review of its last form: `.agent-workflow/review.json`, which only the owner
      writes, makes the check fail;
    - from round 3, an important finding caused by a correction asks for a different approach, not another patch;
    - from round 6, only the owner may defer an important pre-existing finding that does not stop the feature from
      being used: it gets an issue in this GitHub repository and blocks the promotion until it is fixed;
    - a security problem is never deferred: it is fixed before the merge, in its own task when it is in work
      delivered earlier; the
      public texts of the task describe it only in general terms, the details stay in a private advisory
      (`SECURITY.md`);
    - the first change on a task delivered before method 2.1.0 starts its first round with
      `--from-revision <revision of the first plan of that change, not of a later replan>`: the earlier
      work is not reviewed again.
  - Details: `CONTRIBUTING.md`.
- Workflow validator: Python ≥ 3.11 + `jsonschema` ≥ 4.23 in a git-ignored `.venv`:
  `.venv/bin/python skills/agent-workflow/validate_handoff.py <handoff.json> --check-files`.
- Workflow tooling: `.venv/bin/python skills/agent-workflow/wf.py <command>` (written `wf` below;
  reference: `skills/agent-workflow/references/tooling.md`). Step flow of the Executor:
  `wf step start <approved plan> <step>` (preflight and baseline; writes `.active-step.json`, never
  committed), the work, `wf check <approved plan> <step>` (runs the approved verification command and
  stores `evidence/<step>.<criterion>.r<N>.json`; check it for home paths before committing),
  `wf report <slug> --plan <approved plan> --step <step> --cycles <n> --status <status> --result
  <AC>=<STATUS>:<evidence file>`, then `wf step finish <slug>`. Evidence the command does not cover
  goes in the report text and in an evidence file. `wf status <slug>` and `wf next <slug>` show where a
  task is.
- **Owner-run commands** (human only; the owner runs them, in the Claude Code session with the `!`
  prefix): `wf approve`, and `wf upgrade|adopt|rollback|uninstall --apply`. Agents never run them.
  Plan approval, schema 2.0: the Planner presents the plan with the first 8 characters of its digest;
  the owner runs
  `! .venv/bin/python skills/agent-workflow/wf.py approve WORKFLOW_HANDOFFS/<slug>/plan.r<N>.json --approver semola --statement "<owner's own words, acknowledging each HIGH trigger>" --confirm <digest8>`.
  The approver is always given as `--approver semola` (owner decision, 2026-12-08), never left to the
  default. Schema 1.0 plans already approved stay valid (legacy approval, not content-bound).
- Not adopted: the optional guard hooks and harness profiles other than `local` (owner decision in
  `agent-workflow-2-upgrade`); a LOW-risk batch of steps only when a plan proposes it and the owner
  approves it.

## Safety and Preservation

- Protect secrets and personal data. Commit identities use only `*@users.noreply.github.com`.
  Never commit `.env`, keys or tokens.
- No production writes, releases, deployments, force-pushes or history rewrites without explicit
  owner authorization.
- **Protected paths:** `.githooks/`, `skills/`, `agents/`, `instructions/`. The Executor does not
  modify them unless the approved plan's scope names them explicitly. Required check after any
  change to them:
  - `.venv/bin/python skills/agent-workflow/validate_handoff.py skills/agent-workflow/handoff.example.json --check-files`
  - `.venv/bin/python skills/agent-workflow/wf.py doctor --target .` (0 problems)
  - `.venv/bin/python -m unittest discover -s skills/agent-workflow/tests`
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
  .venv/bin/python -m unittest discover -s skills/agent-workflow/tests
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
  anything, run `--require-approved-plan` on the approved snapshot (`wf step start` includes it).
- A `command` verification is run verbatim by `wf check`: write one exact shell command, never prose, and
  chain parts with `&&` so that every part decides the exit code (`;` keeps only the last one). Learned in
  `agent-workflow-2-upgrade` S2, whose prose check ran only its last part.
- Docs that cite external facts cite only retrieved sources and mark the rest **UNVERIFIED**.
- Performance claims (cold start, idle RAM, binary size) come from measurement only.
