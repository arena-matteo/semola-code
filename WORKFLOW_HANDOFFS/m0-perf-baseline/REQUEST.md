# Original request: m0-perf-baseline

Source: Claude Code session, owner message of 2026-12-07 (verbatim): "avvia T08", after T07 was merged (PR #13, #14) and v0.1.0-alpha.1 was published as a pre-release.

Owner decisions taken before the plan (2026-12-07):

- Where the performance check runs: "Linux on main + 3 OS on tags (Recommended)": Linux on every push to main; Windows, macOS and Linux in the release workflow on version tags and on pull requests that touch the release or perf files.
- Baseline machines: "CI runners + your Fedora PC (Recommended)": the three CI runners plus a measurement on the owner's Fedora PC, run by the Executor.

Task request, as written in `docs/ROADMAP.md` (block T08, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: m0-perf-baseline
Intent: Add a repeatable measurement script (cold start to first editable editor, idle RAM of the whole process tree after 10 s, artifact size) and record per-OS baselines; turn the budgets in §Quality gates into a CI check with tolerance.
Task class: substantial
Context: Budgets are proposals pending these measurements (docs/ROADMAP.md §Quality gates). STACK_DECISION risks R2, R3. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m0-perf-baseline/.
Constraints: App emits a 'ready' timestamp when the editor is focusable; script reads it. Measurements: 5 runs, report median. CI gate warns (not fails) until three green runs exist, then fails. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/m0-perf-baseline, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: docs/PERFORMANCE.md table per OS (median of 5); CI job output; decision note if a budget is changed.
Out of scope: Optimisations. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-portable-packaging
Narrowest verification: npm run perf:check (PROPOSED until M0 defines the toolchain)
HIGH-risk triggers: none expected
```
