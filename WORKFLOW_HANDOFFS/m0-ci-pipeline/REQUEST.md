# Original request: m0-ci-pipeline

Source: Claude Code session, owner message of 2026-12-06 (verbatim): "avvia T06", after T05 was merged (PR #11).

Owner decision taken before the plan (2026-12-06), asked because the repository is private on GitHub Free (2000 Actions minutes a month; Linux 1x, Windows 2x, macOS 10x):
- question: which OS run on PRs and on pushes to main;
- answer: "3 OS su PR, Linux su main (Consigliato)", i.e. all three OS on every PR and on manual runs, Linux only on pushes to main.

Task request, as written in `docs/ROADMAP.md` (block T06, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m0-ci-pipeline
Intent: Add a CI workflow running `npm run verify` and a debug build on windows-latest, macos-latest and ubuntu-22.04 for every PR and push to main; plus a workflow-handoff validation job.
Task class: substantial
Context: Quality gates in docs/ROADMAP.md §Quality gates. AppImage GLIBC note: build Linux on Ubuntu 22.04 (KB S4). Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-ci-pipeline/.
Constraints: Pinned action versions (commit SHA). Cache npm and cargo. No secrets required. Job names stable so they can become required checks. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m0-ci-pipeline, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Green CI run URL on the PR for all three OS jobs; workflow file passes `actionlint` (if available) or a YAML parse check.
Out of scope: Release artifacts (m0-portable-packaging), perf gates (m0-perf-baseline). Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-editor-core
Narrowest verification: gh run list --branch chore/m0-ci-pipeline --limit 1
HIGH-risk triggers: CI configuration (build matrix)
```
