# Original request: repo-bootstrap (verbatim)

Source: owner message in the Claude Code session of 2026-12-04, pasted as "PROMPT 2/3".

# PROMPT 2/3 — Repo bootstrap, workflow template install, commit policy (workflow task slug: repo-bootstrap)

Objective: Initialize the Semola Code git repository, install the agent-workflow template and a project context file, configure the remote, and enforce commit/push rules using a no-reply email.

Context:
- Local project dir already contains ./docs/ and WORKFLOW_HANDOFFS/ from the previous task.
- Template archive: <AGENT_WORKFLOW_TEMPLATE_PATH> (agent-workflow.tar.gz; contents: agents/, skills/, instructions/, project-context.example.md, docs). Remote host: GitHub (use gh CLI if authenticated, else print exact manual steps).
- Same conventions as the user's other projects.

Requirements:
1. `git init -b main`; create remote repo "semola-code" (visibility variable at top of script, default private); set `origin`.
2. Configure LOCAL identity only: user.name=<GIT_USER_NAME>; user.email=<GITHUB_ID>+<GITHUB_USERNAME>@users.noreply.github.com. Verify with `git config --local --list`. Instruct to enable GitHub "Block command line pushes that expose my email".
3. Install the template: extract into the repo root so that agents/, skills/, instructions/ sit at the locations the template expects (`skills/agent-workflow/validate_handoff.py`, `skills/change-assurance/certify_change.py`). Keep template docs under ./agent-workflow-docs/. Do not modify template files except to fix paths; list any change.
4. Create ./project-context.md from project-context.example.md, filled for Semola Code: architecture line (Promptizer→Prompter→Planner→Executor, manual handoffs only), repo conventions, protected paths (`.githooks/`, `skills/`, `agents/`, `instructions/`), HIGH-risk approvers (placeholder: "one human acknowledges each trigger"), regression suite commands (placeholder `<TBD after M0 skeleton>`, to be filled when M0 lands), verification rules.
5. Add `commit-msg` hook (in ./.githooks, activated via `git config core.hooksPath .githooks`) enforcing Conventional Commits (feat, fix, docs, refactor, test, chore, build, ci, perf; optional scope; imperative subject ≤72 chars).
6. Add `pre-push` hook failing if any outgoing commit has author or committer email not matching `*@users.noreply.github.com`.
7. Add: .gitignore (Rust, Node, Tauri, OS/editor junk, build artifacts; WORKFLOW_HANDOFFS/ is tracked, not ignored), .gitattributes (`* text=auto eol=lf`, binaries marked), README.md (name, description, status, stack placeholder, workflow usage pointer), LICENSE (MIT), CONTRIBUTING.md (commit convention, branch policy, workflow rules), CHANGELOG.md (Keep a Changelog header).
8. Branching: `main` receives changes via PR/squash; work on `feat/*`, `fix/*`, `chore/*`. Initial commits go to main, later work on branches.
9. Atomic commits in order: `chore: initialize repository`, `docs: add knowledge base and feature specification`, `chore: add agent-workflow template`, `docs: add project context`, `chore: add git hooks and repo conventions`.
10. Final verification: `git log --all --format='%h %an <%ae> | %cn <%ce> | %s'` shows only the noreply email; `git remote -v`; `python skills/agent-workflow/validate_handoff.py` runs without import errors on the example handoff.

Assumptions:
- <GIT_USER_NAME>, <GITHUB_USERNAME>, <GITHUB_ID> read from `gh api user` when available; otherwise ask the user once and stop.
- No force-push or history rewrite without explicit confirmation.
- WORKFLOW_HANDOFFS/ audit trail is committed.

Out of scope: application code, CI pipelines, release automation.

Acceptance criteria:
1. `origin` set, `main` pushed, hooks active (bad commit message rejected, non-noreply push rejected, both tested with a dry run that leaves no commit behind).
2. No personal email in `git log --all`.
3. Template files present at expected paths; project-context.md exists with no unfilled placeholders other than the declared TBDs.

Expected response format: canonical handoff JSON per template + compact executed-command list + verification output + any manual step left to the user.

DONE WHEN: `git log --all --format=%ae | sort -u` outputs only the noreply address, `git config core.hooksPath` outputs `.githooks`, and `ls project-context.md skills/agent-workflow/validate_handoff.py` succeeds.
