# roadmap: PLAN r2 (review view of `plan.r2.json`), PENDING

**Evolution EV-001:** text conversions in the style of Notepad++. Evidence and the full proposal are in `change/THINK.r2.md`.

**Risk:** MEDIUM. The plan extends the scope to `docs/FEATURES.md`, `docs/KNOWLEDGE_BASE.md` and the KB check script; your approval of r2 authorizes that extension. Rollback: `git revert`.

| # | Step | Role | Check |
| --- | --- | --- | --- |
| — | S1–S3 | done (r1) | reports r2 |
| 1 | C1-PIN | suite `change/checks/run_suite.sh` (KB check, roadmap check, handoff validation) | 3 PASS |
| 2 | C2-BASE | baseline run | all PASS |
| 3 | C3-KB | KB topic "n. Text conversions" + sources | `check_docs.py` |
| 4 | C4-FEATURES | TX-01…TX-09 in FEATURES.md + KB check extended | `check_docs.py` ALL PASS |
| 5 | C5-ROADMAP | tasks `m1-text-conversions`, `m2-text-conversions-extra`, D12, coverage | `check_roadmap.py`: 39/39 Must covered |
| 6 | C6-VERIFY | re-verify S1–S3 | AC1–AC3 |
| 7 | C7-POST | post run | same checks, all PASS |
| 8 | C8-CERT | `certify_change.py` | CERTIFIED |

New criteria: CR1 (KB topic), CR2 (features), CR3 (roadmap), REG1 (no regression).
