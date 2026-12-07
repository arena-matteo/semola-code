# fill-project-context-regression: THINK (decision record)

## Evidence (collected 2026-12-07)

| Item | Value | Source |
| --- | --- | --- |
| Placeholder | `project-context.md` line 56: `` `<TBD after M0 skeleton>`. Task `fill-project-context-regression` fills this in when M0 lands. `` inside the "Regression suite commands" bullet of Safety and Preservation | `project-context.md` |
| ROADMAP list | `npm ci`, `npm run verify`, `npm run test:e2e`, `npm run perf:check`, `validate_handoff.py skills/agent-workflow/handoff.example.json --check-files` | `docs/ROADMAP.md` §Quality gates → Regression suite |
| npm scripts on main | `dev`, `build`, `preview`, `tauri`, `lint`, `format`, `format:check`, `typecheck`, `test`, `verify`, `perf:check`, `check:no-logs`; **no `test:e2e`** | `package.json` at 8ae3f23 |
| perf:check | `python3 scripts/perf/measure.py --check`; needs `-- <program>` (prints usage and exits 2 without it), a release build, and psutil; warn mode, so it exits 0 when values are over budget | `scripts/perf/measure.py`, `docs/PERFORMANCE.md` |
| Script tests | `scripts/ci` (7 tests), `scripts/release` (12), `scripts/perf` (18), run in CI or locally with `unittest discover` | m0-ci-pipeline, m0-portable-packaging, m0-perf-baseline |
| Protected paths | `project-context.md` is not a protected path (`.githooks/`, `skills/`, `agents/`, `instructions/`) | `project-context.md` |

## Decisions

1. **Commands** (owner decisions in REQUEST.md), run from the repository root, in this order:
   1. `npm ci`
   2. `npm run verify`
   3. `.venv/bin/python -m unittest discover -s scripts/ci -p 'test_*.py'`
   4. `.venv/bin/python -m unittest discover -s scripts/release -p 'test_*.py'`
   5. `.venv/bin/python -m unittest discover -s scripts/perf -p 'test_*.py'`
   6. `.venv/bin/python skills/agent-workflow/validate_handoff.py skills/agent-workflow/handoff.example.json --check-files`
   7. `npm run tauri build -- --no-bundle && npm run perf:check -- -- src-tauri/target/release/semola-code`
2. **Notes in the bullet:** the perf check needs psutil 7.2.2 for `python3`, opens the app window five times, and is warn-only until `docs/PERFORMANCE.md` lists three within-budget CI runs, so change-assurance compares its numbers, not only its exit code. No E2E suite exists yet; `npm run test:e2e` is added when the E2E task lands.
3. **"Run green on main once"** is met by running every command on the code of `main` at 8ae3f23, before this task changes anything outside its own `WORKFLOW_HANDOFFS/` folder (S1). The run records, for each command, the exit code and the output tail in `evidence/regression-run.txt`. Paths and the account name are not written.
4. **Only that bullet changes** in `project-context.md` (S2). The ROADMAP list stays as written: it is a plan, and the deviation is recorded here and in the PR body.

## Deviations

- The ROADMAP list is not copied as is: `npm run test:e2e` does not exist (left out with a note), `perf:check` gets its build and program path, and the three script test suites are added (owner decisions).

## Risk

Planner computes **LOW**: one documentation bullet; the commands are already used by CI and earlier tasks. Running the perf check opens and closes the app window five times on the owner's PC.

**Rollback:** `git revert` of the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
