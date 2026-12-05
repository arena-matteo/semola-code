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
| S6 launch smoke | PASS | `report.S6.r1.json`; `evidence/launch.txt` ('semola: ready'); owner saw the window |
| C6-CERT | superseded | CR-001 NOT_CERTIFIED only on G8 (record omitted `evidence/`); see `change/cr-001-dry-run.r2.md` |
| r3 E1-PIN … E6-CERT (CR-002: vitest.config.ts import fix; resolves CR-001) | PASS | `change/change-certificate.r3.json`: CERTIFIED_WITH_RESERVATIONS (declared K11 deviation) |

- Meanwhile (2026-12-05): evolution EV-001 of task `roadmap` added text conversions (TX-01…TX-09, tasks T32 `m1-text-conversions` and T55 `m2-text-conversions-extra`), CERTIFIED, PR #4.
- Evolution EV-002 of task `roadmap` (activity log + TX-02 warning popup): CERTIFIED and merged (PR #6), after the certifier fix for steps completed under earlier revisions (template 1.5.2, PR #5).
- Note for `m0-activity-log` (owner, 2026-12-05: log files are never committed): its plan must add `*.log` and `logs/` to .gitignore and a check that no log file is tracked. App log paths (`data/`, `src-tauri/data/`, `target/`) are already ignored.
- Pre-push hook bug: **fixed** (task `fix-pre-push-published-commits`, PR #3).
- Certifier dry run on r2: G1, G2 and G3 PASS. G4–G7 fail only because the steps have not run yet.

## Next actions, in order

1. Done 2026-12-05: owner accepted the CR-002 reservation (`change/acceptance.r3.md`); PR to main with the criteria checklist, squash-merged.
2. Next roadmap task: `m0-portable-data-dir` (T02).

## Template defect: resolved (2026-12-04)

The owner chose option (a). Task `fix-certifier-decision-record` (PR #2, merged into `main` and merged into this branch) taught `certify_change.py` gate G2 to read the `Contingencies:` statement from the decision-record artifact named by `payload.decision_record`. Template version 1.5.1; the master template at `~/Documents/workspace/agent-workflow` has the same fix.

Checked: on this plan r2 (`decision_record` = `A4` → `change/THINK.r2.md`) the statement is found and G2 passes. The "Known template defect" paragraph in `change/THINK.r2.md` is now outdated. It stays unchanged, because drafts are immutable; this note supersedes it.

## Useful commands

```sh
.venv/bin/python skills/agent-workflow/validate_handoff.py WORKFLOW_HANDOFFS/m0-tauri-scaffold/plan.r2.json --check-files
npm run lint && npm run format:check && npm run typecheck && npm run build
cargo build --manifest-path src-tauri/Cargo.toml
```

Note (2026-12-05, m0-activity-log S1): the tracked launch log of this task was renamed to `evidence/launch.txt` and every SHA-256 in these records was re-chained, with the owner's approval. See `WORKFLOW_HANDOFFS/m0-activity-log/rehash/REHASH.md`; the originals are in commit 9f7b989.
