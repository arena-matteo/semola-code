# THINK: env-dev-branching

## Evidence (collected 2026-12-11, `main` fcd87b9)

- `CONTRIBUTING.md` §Branches: "`main` is protected by convention. It receives changes only through a pull request, merged by squash."; work on `feat/`, `fix/`, `chore/` branches.
- `docs/ROADMAP.md` §Git flow per task: step 1 "Branch from up-to-date `main`", step 5 "Squash-merge into `main` once CI is green and the owner approves"; step 6 fixes on `fix/<slug>`.
- `project-context.md` line 41: "Branches `feat/<slug>`, `fix/<slug>`, `chore/<slug>`; PR with squash into `main`."
- `.github/workflows/ci.yml`: `pull_request` and `push` on `[main]`, plus `workflow_dispatch`; the `perf (linux)` job runs on pushes to `main` and manual runs. `release.yml`: version tags `v*` and, for its own file, pull requests to `main`.
- README §Continuous integration describes the triggers, the cost and the merge rule in terms of `main`.
- The `wf` tools, the schemas and the protected paths `skills/`, `agents/`, `instructions/` hold no branch name; `.githooks/pre-push` only checks commit emails.
- GitHub: default branch `main`; squash, merge and rebase merges allowed. Branch protection answers 403 (private repository on GitHub Free), so no server-side rule can stop a direct push.
- The Actions quota is used up until 2027-01-01: every CI job is reproduced locally and the merge is an owner exception.

## Decisions

1. **Roles.** `main` = PROD: what is released, the only branch that gets version tags. `env/dev` = SYST TEST: integration of finished tasks, tested together before promotion. Work branches `feat/<slug>`, `fix/<slug>`, `chore/<slug>` start from `env/dev`.
2. **Task flow.** Branch from an up-to-date `env/dev`; the task's PR targets `env/dev` and is squash-merged after green CI (or the local-CI owner exception) and the owner's approval, as today.
3. **Promotion.** When the owner decides, a PR `env/dev` → `main` titled `release: promote env/dev to main (<date>)`, merged with a **merge commit** (not squash), so `main` and `env/dev` share their history and later promotions do not conflict. Its body lists the tasks promoted. Then `env/dev` is fast-forwarded to `main` (`git push origin main:env/dev`, never forced), so both branches point at the same commit.
4. **Hotfix.** An urgent fix to PROD: `fix/<slug>` from `main`, PR into `main` (squash), then a PR `main` → `env/dev` with a merge commit to bring it back.
5. **CI.** `ci.yml` runs on pull requests and pushes to `main` and `env/dev`; a push to `env/dev` runs like a push to `main` (Linux only). The `perf` job stays on pushes to `main` and manual runs. `release.yml` is unchanged.
6. **Local guard** (`.githooks/pre-push`, a protected path: covered by the approval of this plan): a push that updates `refs/heads/main` or `refs/heads/env/dev` is refused unless `SEMOLA_PROTECTED_PUSH=1` is set for that command, and even then a non-fast-forward update is refused. The documented uses are creating `env/dev` and the fast-forward after a promotion. Merges done on GitHub do not pass through the hook. A test script covers the cases.
7. **Default branch** on GitHub becomes `env/dev`, so a new PR targets it unless `--base main` is given; README and CONTRIBUTING say that `main` is PROD.
8. **This task** is the last one branched from and merged into `main`. After its merge, `env/dev` is created from the new `main` and becomes the default branch.
9. **Docs.** `CONTRIBUTING.md`, `docs/ROADMAP.md` (Git flow, and decision D14), `project-context.md`, README (CI) and CHANGELOG.

## Deviations

- None from the owner's request. Branch protection is not available, so the rules are conventions plus the local hook.

## Risk

Approval-gate level **MEDIUM**, triggers:
- a protected path (`.githooks/pre-push`);
- a repository setting (default branch) and a new long-lived branch;
- the CI triggers.

Rollback: `git revert` of the task's squash commit, default branch back to `main`, delete `env/dev` (it holds nothing but `main`'s commits until the first task lands).

## Contingencies

- If the hook guard gets in the way of a legitimate push, `SEMOLA_PROTECTED_PUSH=1` for that one command; the owner is told.
- If GitHub refuses the default-branch change, PRs pass `--base env/dev` explicitly and the docs say so.
