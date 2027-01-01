# Contributing to Semola Code

## Setup after cloning

```sh
git config core.hooksPath .githooks
git config --local user.name  "<your name>"
git config --local user.email "<id>+<user>@users.noreply.github.com"
```

On GitHub, turn on **Settings → Emails → "Keep my email addresses private"** and
**"Block command line pushes that expose my email"**.

## Public repository

Since 2026-12-11 the repository is public: anyone can read, clone, download and fork it. For now nobody but the owner changes it (task `repo-public`):

- the owner is the only collaborator, so nobody else can push;
- interactions are limited to collaborators (renewed every six months): others cannot open issues or pull requests, or comment;
- workflows started by pull requests from forks wait for the owner's approval;
- secret scanning and push protection are on;
- commits, merges and pushes keep the owner's no-reply address, enforced by `.githooks/pre-push`;
- security problems are reported privately, never in a public issue: see [SECURITY.md](SECURITY.md).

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

Two long-lived branches (owner decision, `WORKFLOW_HANDOFFS/env-dev-branching/`):

| Branch | Role | Receives |
| --- | --- | --- |
| `main` | **PROD**: what is released; the only branch that gets version tags (`v*`) | promotions from `env/dev`, by pull request only |
| `env/dev` | **SYST TEST**: finished tasks integrated and tested together; the default branch on GitHub | task branches, by pull request only |

- Work happens on short-lived branches cut from an up-to-date `env/dev`:
  - `feat/<task-slug>`: new feature work;
  - `fix/<task-slug>`: fixes;
  - `chore/<task-slug>`: tooling, docs, maintenance.
- **Task pull requests** target `env/dev` (the default) and are merged by **squash**, after a code review (rule 7 below), green CI and the owner's approval. A pull request lists the task's acceptance criteria as a checklist, with evidence for each.
  - Every file is merged in the form that the review read. The CI job `reviewed-files` (`scripts/ci/check_reviewed_files.py`) compares the result of the merge with the review rounds that the pull request brings. It fails for a file changed after its last review, whoever changed it and when (also outside a step, after the closing, or joined by git from two versions), and for a file in no round: if `env/dev` moved, merge it into the branch first; then review the files it lists and record a new round that names them, by hand those that `check_review.py start` does not list. It also refuses a changed text file that holds a carriage return, which the digest does not show: use line feeds and review it again, or exclude it with a reason.
  - Two exceptions: the task records (`WORKFLOW_HANDOFFS/`) are not compared, and a file that the review excluded with a reason passes, named in the output of the job. Three limits: a change of the mode of a reviewed file, or to a file after its exclusion, is not noticed; a pull request that changes the check itself (the script, its job in `ci.yml`, `check_review.py` or `skills/agent-workflow/wflib`) is judged by its own copy, so its review must look for that; and the job does not start when the base of a pull request is changed to `env/dev`, until the next push.
  - The job judges the `env/dev` of its run. Right before the merge, with the head commit of the pull request checked out and nothing uncommitted, `git fetch origin && .venv/bin/python scripts/ci/check_reviewed_files.py origin/env/dev` must exit 0; if `env/dev` moved, it asks to merge it into the branch first. Then merge that same commit: `gh pr merge <number> --squash --match-head-commit <full sha of the head that was checked> --subject "<subject> (#<number>)" --body "<body>"`. Always give the message: otherwise GitHub copies those of the commits, and a `[skip ci]` among them stops the CI of `env/dev`.
- **Promotion to PROD**, when the owner decides: a pull request `env/dev` → `main` titled `chore(release): promote env/dev to main (<date>)`, listing the tasks it brings, merged with a **merge commit** (`gh pr merge <number> --merge --match-head-commit <full sha of the head that was checked>`), never squash, so both branches keep one history. Right before the merge, `.venv/bin/python skills/independent-review/check_review.py pending` must exit 0 with the head commit of the pull request checked out in the project folder and nothing uncommitted (`git status --short` prints nothing), because it reads the files, not the commit; it lists the review findings that are deferred or not settled, but not the minor ones still open, which stay as notes in their review; if `env/dev` moves after that, run it again on the new head. SonarQube is asked too (next point). Then `env/dev` is fast-forwarded to the `main` of GitHub: `git fetch origin && SEMOLA_PROTECTED_PUSH=1 git push origin origin/main:env/dev`. If the hook refuses it because `env/dev` moved meanwhile, never force it: the next promotion joins the two histories.
- **SonarQube before a promotion.** SonarQube Cloud analyses every push to `env/dev` by itself. Right before the merge of a promotion, `.venv/bin/python scripts/ci/check_sonarqube.py "$(git rev-parse origin/env/dev)"`, after `git fetch origin`, must exit 0; the CI job `sonarqube` runs the same script on every pull request into `main`. It passes only when the last analysis of `env/dev` is of that exact commit, its quality gate is `OK`, and every open bug, vulnerability and security hotspot to review has a reason in `scripts/ci/sonarqube_reasons.json`, read from that commit and not from the working folder.
  - A reason says why a finding is **not a defect here**. The owner decides it; it names the exact findings it covers, and it reaches `env/dev` by a pull request like any other change. A real defect gets no reason: it is fixed before the promotion, and a security problem is never excused (rule 7).
  - When a finding with a reason is closed, the script says so: remove its entry. If the code moves and SonarQube opens the finding again with a new key, the reason must be given again.
  - Limits: it knows only what SonarQube knows, so it replaces neither the review nor the tests. Code smells do not block. When SonarQube Cloud does not answer, the promotion waits.
- **No hotfixes for now** (owner decision, 2026-12-23): every fix, also an urgent one, goes through `env/dev` and a promotion; no branch is cut from `main`.
  - Why: a hotfix skips `env/dev`, so written rules alone would have to guarantee what that path guarantees. Four review rounds of `agent-workflow-2-2-1` kept finding gaps in the hotfix rules (deferred findings or unreviewed work reaching PROD, commands that could not run on a branch cut from `main`), and no hotfix was ever made.
  - What it costs: an urgent fix also brings what is in `env/dev`, and waits until no review finding is deferred or unsettled there. A security fix is public from the first push of its branch: follow [SECURITY.md](SECURITY.md).
  - If a hotfix is ever necessary, finding a way to bring them back becomes urgent work, with its own plan (for example a script that makes the checks, instead of instructions to follow by hand). That work reaches `main` by a promotion too, so its plan must say how the urgent fix that asked for it is handled meanwhile.
- **No direct pushes** to `main` or `env/dev`. GitHub protects both (pull request required, required checks as listed in the [README](README.md#continuous-integration), no force push, no deletion; administrators are not enforced, for the fast-forward after a promotion, so for the owner the checks are a rule to follow, not a block), and `.githooks/pre-push` refuses any push that updates them locally, unless `SEMOLA_PROTECTED_PUSH=1` is set for that one command; even then it refuses a push that is not a fast-forward. The only uses are creating `env/dev` and the fast-forward after a promotion.
- The repository bootstrap commits were the only direct commits to `main`; `env-dev-branching` was the last task merged straight into `main`.

## Workflow rules

All changes go through the agent workflow (`agents/`, `skills/`, `instructions/`).
[project-context.md](project-context.md) holds the binding rules. In short:

1. The chain is Promptizer → Prompter → Planner → Executor. A human starts every handoff; no agent invokes another.
2. Each task has its own slug and audit trail in `WORKFLOW_HANDOFFS/<task-slug>/`. That folder is committed.
3. A plan runs only after a human approves its exact revision (`plan.rN.approved.json`). HIGH-risk triggers follow `skills/approval-gate/SKILL.md`.
4. One Executor invocation runs one atomic step and its check, then produces one commit.
5. Any fix or change to work already delivered follows `skills/change-assurance/SKILL.md`: baseline, change, post-run, certify. It is never folded into a new feature task.
6. Protected paths (`.githooks/`, `skills/`, `agents/`, `instructions/`) change only through a task whose scope names them explicitly.
7. Every task, fix or change pull request gets a code review (`/code-review` in Claude Code, or an equivalent independent review) before the merge: before the owner's own check, so that the owner tries the reviewed version, and before the change-assurance post-run and certificate (if any) and the final CI. Corrections asked for by the owner's check get a further round. Confirmed serious findings are reported to the owner and fixed before the merge; from round 6 the owner alone may instead defer one that was not caused by a correction and does not stop the feature from being used, with a GitHub issue, and it then blocks the promotion until it is fixed. A security problem is never deferred: it is fixed before the merge, in its own task when it is in work delivered earlier (rule 5). Everything a task publishes (review records, reports, evidence, commit messages, the pull request) describes a security problem only in general terms, and the details stay in a private advisory ([SECURITY.md](SECURITY.md)). Every plan has this step, whatever its risk; plans written since method 2.1.0 record it in `WORKFLOW_HANDOFFS/<slug>/review/` and check it with `skills/independent-review/check_review.py` (how: `skills/independent-review/SKILL.md`; who reviews and the details for this project: `project-context.md`). There an important finding is never settled as `accepted` (`.agent-workflow/review.json` makes the check fail). Promotions get no review of their own, because the pull requests they bring were already reviewed, but they wait for the `pending` command (Branches, above).

Lessons from past work are public in [arena-matteo/ai-dev-lessons](https://github.com/arena-matteo/ai-dev-lessons). The project skill `.claude/skills/dev-lessons` makes Claude Code read the matching topic. This repository's own rules win when they differ, and a new lesson is written only after the owner approves its text.
