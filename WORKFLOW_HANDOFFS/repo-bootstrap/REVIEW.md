# repo-bootstrap: review view

| Item | Value |
| --- | --- |
| Entry | Direct: the owner pasted the full technical prompt (`REQUEST.md`). No brief stage exists. |
| Canonical JSON | `prompt.r1.json` → `plan.r1.json` → `report.S1…S6.r1.json` |
| Plan approval | **approved retroactively** by the owner on 2026-12-04 ("li approvo"), recorded in `plan.r1.approved.json`. The steps had already run on the owner's direct request. |
| Risk level | HIGH: more than 10 files, plus a push to a new remote. Both were authorized by the owner's explicit request. No approval record exists. |
| Structural validation | PASS for every file (`validate_handoff.py`) |
| `--check-files` | PASS for prompt, plan, the approved snapshot (`--require-approved-plan`) and every `report.*.r2.json`. The `r1` reports still fail that check by design, because they point to the pending plan; `r2` supersedes them. |

Step evidence is in each `report.S*.r1.json` (`payload.results[].evidence`).
