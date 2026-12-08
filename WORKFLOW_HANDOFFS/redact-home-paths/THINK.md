# redact-home-paths: THINK (decision record)

## Evidence (2026-12-08, `main` c907f19)

`git grep -n "/home/[s]emola"` finds, outside `node_modules`:

| File | What | Hash links |
| --- | --- | --- |
| `WORKFLOW_HANDOFFS/agent-workflow-2-upgrade/brief.r1.json`, `prompt.r1.json`, `plan.r1.json`, `plan.r2.json`, `plan.r2.approved.json` | the 2.0.0 template folder (`/home/<account>/Documents/workspace/agent-workflow2.0.0`) in assumption U1 and in the S1 action | each file is referenced by the sha256 of its bytes: prompt → brief, plans → prompt, approval `source_ref` → plan r2, reports and `evidence/*.json` (`plan_sha256`) → approved plan, reports → their evidence files |
| `WORKFLOW_HANDOFFS/fix-pre-push-published-commits/checks/test_prepush.sh` | `git clone -q /home/<account>/Documents/workspace/semola-code` | none |
| `src-tauri/src/content.rs` | `/home/<account>/x` in a redaction test | out of scope (intentional) |

A trial on a temporary worktree confirmed that replacing the path alone makes 4 upgrade files fail validation (predecessor digest mismatch), the r2 approval fail, and the 3 reports stale.

## Decisions

1. Replace `/home/<account>/Documents/workspace/agent-workflow2.0.0` with `<template>` and `/home/<account>/Documents/workspace/semola-code` with `<repo>` in the upgrade records.
2. **Re-chain** (owner decision): recompute the sha256 of every changed file and replace its old hash wherever it appears in the task folder (predecessor fields, the approval `source_ref`, report predecessors, `evidence_ref`, evidence `plan_sha256`), repeating until no hash changes. The script that does it is kept as `WORKFLOW_HANDOFFS/redact-home-paths/rechain.py` (standard library only) and the old → new hash of every file goes to `REDACTION.md` in this folder, so the original approval can still be matched to the original bytes in git history.
3. `test_prepush.sh`: take the repository from git at run time (`R=$(git rev-parse --show-toplevel)` before the `cd`), so the script works the same without the absolute path.
4. Check: every JSON of the upgrade folder validates with `--check-files` (the approval with `--require-approved-plan`), and `git grep "/home/[s]emola" -- WORKFLOW_HANDOFFS` finds nothing.
5. The paths stay in older commits; no history rewrite (owner rule).

## Risk

Approval-gate level **HIGH**, trigger: **approved records are changed** (the upgrade task's approved plan and the files linked to it). Mitigations: a mechanical, reviewable script; the old → new hash table; the validator and the CI `handoffs` job check the result; git history keeps the original bytes.

**Rollback:** `git revert` of the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
