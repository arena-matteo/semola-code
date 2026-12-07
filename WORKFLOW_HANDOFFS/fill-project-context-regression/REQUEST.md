# Original request: fill-project-context-regression

Source: Claude Code session, owner message of 2026-12-07 (verbatim): "avvia T09", after T08 was merged (PR #15, #16).

Owner decisions taken before the plan (2026-12-07), after the Executor found that the ROADMAP list does not match the repository (no `test:e2e` script; `perf:check` needs a release build and the program path; the Python script tests are not listed):

- E2E: "Omit it, with a note (Recommended)": the bullet lists only real commands and says that `npm run test:e2e` is added when the E2E task lands.
- Perf check: "Yes, full command (Recommended)": `npm run tauri build -- --no-bundle && npm run perf:check -- -- src-tauri/target/release/semola-code`.
- Script tests: "Yes, all three (Recommended)": `unittest discover` for `scripts/ci`, `scripts/release` and `scripts/perf`.

Task request, as written in `docs/ROADMAP.md` (block T09, pasted verbatim):

```text
TASK REQUEST — paste into Promptizer
Slug: fill-project-context-regression
Intent: Replace `<TBD after M0 skeleton>` in project-context.md with the real regression-suite commands established in M0 (§Quality gates → Regression suite).
Task class: small_change
Context: project-context.md Safety and Preservation section; commands defined by m0-tauri-scaffold, m0-ci-pipeline, m0-perf-baseline. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/fill-project-context-regression/.
Constraints: Only that bullet changes. Every command listed must have been run green on main once; paste its output tail as evidence. Plan ≤ 6 atomic steps, one Conventional Commit per step on branch chore/fill-project-context-regression, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: Diff of project-context.md limited to the regression bullet; output of each command.
Out of scope: Any other project-context change. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m0-perf-baseline
Narrowest verification: grep -c 'TBD after M0' project-context.md  # expect 0
HIGH-risk triggers: none expected
```
