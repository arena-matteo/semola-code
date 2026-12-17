# THINK: m1-file-icons, revision 3

## Evidence (2026-12-17, after S6)

- CI run 50159376595 on 796cee3 (records only, same code as the green 91dc747): Linux failed in one test of 1452, "switches the whole UI and the open editor to another language live" in `src/app/editor-workbench.test.ts`. Windows passed; macOS had not started and the run was cancelled.
- On this computer the test fails about one time in four with this branch (5 of 17 runs) and never on d3fca8f (14 runs).
- Cause: the test looks for "Terminale", the name of the terminal's tab, without waiting. The terminal opens on purpose only after the first paint (`Workbench.svelte`, startup budget). The icons move the timing by some milliseconds. The app is right, the test is fragile.
- With the test waiting for the terminal, in a separate copy: 20 runs of 20 pass, and the whole suite passes five times in a row.

## Decisions

S1 to S6 stay as done; the merge moves from S6 to a new step.

14. S7: in that test only, `vi.waitFor` around the check of "Terminale"; what it checks does not change. Then final CI on the three systems, squash-merge of PR #87 into `env/dev`, branch deleted. No new code review: one line of a test changes.

## Risk

MEDIUM, as in revision 1. No code of the app changes in S7.
