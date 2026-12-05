# m0-tauri-scaffold: resume note (updated 2026-12-04, end of session)

This is a resume summary, not a contract. The canonical files are the JSON envelopes listed below.

## Where we are (updated 2026-12-05)

- **Branch:** `chore/m0-tauri-scaffold`, in sync with origin. `main` (with PR #1, #2 and #3) is merged into it.
- **Plan r2 approved** ("2: I approve the plan r2.", `plan.r2.approved.json`). It includes change CR-001: restore the Android/iOS icon sets.

| Step | Status | Evidence |
| --- | --- | --- |
| S1 front end | PASS (r1) | `report.S1.r1.json` |
| S2 Tauri backend | PASS (r1), reopened by CR-001 | `report.S2.r1.json` |
| S3 lint/format/typecheck | PASS (r1) | `report.S3.r1.json` |
| C1-PIN regression suite | PASS | `report.C1-PIN.r1.json`; suite `change/checks/run_suite.sh` (6 checks) |
| C2-BASE baseline run | PASS | `report.C2-BASE.r1.json`; `change/runs/baseline.r2.json` (6/6 PASS) |
| C3-CHANGE mobile icons | PASS | `report.C3-CHANGE.r1.json`; 35 files in android/ + ios/, desktop icons unchanged |
| C4-VERIFY re-verify S2 | PASS | `report.C4-VERIFY.r1.json`; cargo build exit 0 |
| C5-POST regression after change | PASS | `report.C5-POST.r1.json`; `change/runs/post.r2.json` (6/6 PASS) |
| S4 unit tests | PASS | `report.S4.r1.json`; Vitest 4 tests, Rust 1 test |
| S5 verify script, DEPENDENCIES.md, README, CHANGELOG | PASS | `report.S5.r1.json`; `npm run verify` exit 0 |
| S6 launch smoke | PASS | `report.S6.r1.json`; `evidence/launch.log` ('semola: ready'); owner saw the window |
| C6-CERT | pending | certify CR-001 |

- Meanwhile (2026-12-05): evolution EV-001 of task `roadmap` added text conversions (TX-01…TX-09, tasks T32 `m1-text-conversions` and T55 `m2-text-conversions-extra`), CERTIFIED, PR #4.
- Evolution EV-002 of task `roadmap` (activity log + TX-02 warning popup): CERTIFIED and merged (PR #6), after the certifier fix for steps completed under earlier revisions (template 1.5.2, PR #5).
- Note for `m0-activity-log` (owner, 2026-12-05: log files are never committed): its plan must add `*.log` and `logs/` to .gitignore and a check that no log file is tracked. App log paths (`data/`, `src-tauri/data/`, `target/`) are already ignored.
- Pre-push hook bug: **fixed** (task `fix-pre-push-published-commits`, PR #3).
- Certifier dry run on r2: G1, G2 and G3 PASS. G4–G7 fail only because the steps have not run yet.

## Known follow-up

- `vitest.config.ts` (from S4) imports `./vite.config` without the `.ts` extension. Vite warns that the future native config loader will not support it. The fix is one line; it needs a tracked change (change-assurance on this task, or the next task that touches the test setup).

## Next actions, in order

1. **Executor:** C6-CERT: `certify_change.py` on `change/change-record.r2.json` (dry run, then `--write`). This closes CR-001.
2. Then, per K11 (one open change per task), CR-002: plan r3 fixing the `vitest.config.ts` import (see Known follow-up), approved by the owner, before the PR.
3. After C6-CERT: open a PR with the criteria checklist (AC1–AC6, CR1, REG1) and squash-merge into `main`.
4. Next roadmap task: `m0-portable-data-dir` (T02).

## Template defect: resolved (2026-12-04)

The owner chose option (a). Task `fix-certifier-decision-record` (PR #2, merged into `main` and merged into this branch) taught `certify_change.py` gate G2 to read the `Contingencies:` statement from the decision-record artifact named by `payload.decision_record`. Template version 1.5.1; the master template at `~/Documents/workspace/agent-workflow` has the same fix.

Checked: on this plan r2 (`decision_record` = `A4` → `change/THINK.r2.md`) the statement is found and G2 passes. The "Known template defect" paragraph in `change/THINK.r2.md` is now outdated. It stays unchanged, because drafts are immutable; this note supersedes it.

## Useful commands

```sh
.venv/bin/python skills/agent-workflow/validate_handoff.py WORKFLOW_HANDOFFS/m0-tauri-scaffold/plan.r2.json --check-files
npm run lint && npm run format:check && npm run typecheck && npm run build
cargo build --manifest-path src-tauri/Cargo.toml
```
