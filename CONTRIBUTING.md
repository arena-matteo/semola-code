# Contributing to Semola Code

## Setup after cloning

```sh
git config core.hooksPath .githooks
git config --local user.name  "<your name>"
git config --local user.email "<id>+<user>@users.noreply.github.com"
```

On GitHub, turn on **Settings → Emails → "Keep my email addresses private"** and
**"Block command line pushes that expose my email"**.

## Commit convention

The subject follows [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/).
The `.githooks/commit-msg` hook enforces it:

```
<type>[(scope)][!]: <imperative subject, at most 72 characters, no trailing period>
```

- Types: `feat`, `fix`, `docs`, `refactor`, `test`, `chore`, `build`, `ci`, `perf`.
- Scope: optional, lowercase (for example `explorer`, `terminal`, `outline`, `workflow`).
- Write the subject in the imperative: "add", not "added" or "adds".
- One logical change per commit. In the workflow, that means one approved plan step.

## Identity and pushing

- Every commit must use a GitHub no-reply email (`*@users.noreply.github.com`), as author and as committer.
- The `.githooks/pre-push` hook refuses any push that contains another email.
- No force-push and no history rewrite on shared branches without explicit confirmation from the owner.

## Branches

- `main` is protected by convention. It receives changes only through a pull request, merged by squash.
- Work happens on short-lived branches:
  - `feat/<task-slug>`: new feature work;
  - `fix/<task-slug>`: fixes;
  - `chore/<task-slug>`: tooling, docs, maintenance.
- The repository bootstrap commits were the only direct commits to `main`.
- A pull request lists the task's acceptance criteria as a checklist, with evidence for each.

## Workflow rules

All changes go through the agent workflow (`agents/`, `skills/`, `instructions/`).
[project-context.md](project-context.md) holds the binding rules. In short:

1. The chain is Promptizer → Prompter → Planner → Executor. A human starts every handoff; no agent invokes another.
2. Each task has its own slug and audit trail in `WORKFLOW_HANDOFFS/<task-slug>/`. That folder is committed.
3. A plan runs only after a human approves its exact revision (`plan.rN.approved.json`). HIGH-risk triggers follow `skills/approval-gate/SKILL.md`.
4. One Executor invocation runs one atomic step and its check, then produces one commit.
5. Any fix or change to work already delivered follows `skills/change-assurance/SKILL.md`: baseline, change, post-run, certify. It is never folded into a new feature task.
6. Protected paths (`.githooks/`, `skills/`, `agents/`, `instructions/`) change only through a task whose scope names them explicitly.
