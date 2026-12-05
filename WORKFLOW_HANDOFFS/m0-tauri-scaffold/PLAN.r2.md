# m0-tauri-scaffold: PLAN r2 (review view of `plan.r2.json`), PENDING

Change CR-001 (`change_request`): restore `src-tauri/icons/android` and `src-tauri/icons/ios`.

**Risk: HIGH** (more than 10 generated files) plus change-assurance. Rollback: `git rm -r src-tauri/icons/android src-tauri/icons/ios`.

| # | Step | Role | Check |
| --- | --- | --- | --- |
| — | S1, S2, S3 | done (r1) | reports r1 |
| 1 | C1-PIN | pin: create `change/checks/run_suite.sh` + desktop icon SHA-256 list | suite: 6 checks PASS |
| 2 | C2-BASE | baseline run → `change/runs/baseline.r2.json` | all PASS |
| 3 | C3-CHANGE | `tauri icon` into a temp dir, copy only `android/` and `ios/` | CR1: directories present |
| 4 | C4-VERIFY | re-verify S2 (`cargo build`) | AC2 |
| 5 | C5-POST | post run → `change/runs/post.r2.json` | same checks, all PASS |
| 6–8 | S4, S5, S6 | unchanged from r1 | AC4, AC5, AC6 |
| 9 | C6-CERT | `certify_change.py` | verdict (see the G2 defect in `HANDOFF.md`) |

New criteria:
- **CR1:** mobile icon sets present.
- **REG1:** suite green before and after the change; desktop icons byte-identical.
