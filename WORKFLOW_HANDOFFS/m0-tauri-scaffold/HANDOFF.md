# m0-tauri-scaffold: resume note (updated 2026-12-04, end of session)

This is a resume summary, not a contract. The canonical files are the JSON envelopes listed below.

## Where we are

- **Branch:** `chore/m0-tauri-scaffold`, pushed to origin and rebased onto `main` (`fc26c1e`, after PR #1 merged). No PR is open yet: it opens after the task's last step.
- **Plan r1** (`plan.r1.approved.json`, approved "Per il punto 4 approvo"):

  | Step | Status | Commit / evidence |
  | --- | --- | --- |
  | S1 front end | PASS | `report.S1.r1.json`, commit "build(ui): add Svelte and TypeScript front-end scaffold" |
  | S2 Tauri backend | PASS | `report.S2.r1.json`, commit "build(tauri): add Tauri 2 backend shell" |
  | S3 lint/format/typecheck | PASS | `report.S3.r1.json`, commit "build(ui): add lint, format and typecheck tooling" |

- **Open change CR-001.** The owner asked to keep the Android/iOS icon sets that S2 deleted. **Plan r2 is drafted and PENDING owner approval:**
  - `plan.r2.json`
  - `PLAN.r2.md`
  - `change/THINK.r2.md`
  - `change/change-record.r2.json`

  Per K9, nothing runs until r2 is approved.

## Next actions, in order

1. **Owner:** review `PLAN.r2.md` and decide on the template defect below. Then approve r2, acknowledging the HIGH trigger (more than 10 generated icon files).
2. **Executor:** create `plan.r2.approved.json` with the real approval, run the preflight (`validate_handoff.py … --require-approved-plan`), then run **C1-PIN** only.
3. Then, one invocation each: C2-BASE → C3-CHANGE → C4-VERIFY → C5-POST → S4 → S5 → S6 → C6-CERT.
4. After C6-CERT: push, open a PR with the criteria checklist (AC1–AC6, CR1, REG1), and squash-merge into `main` once the owner approves.
5. Next roadmap task: `m0-portable-data-dir` (T02).

## Blocking decision for the owner

The template is internally inconsistent:
- `validate_handoff.py` requires `payload.decision_record` to be an artifact ID.
- `certify_change.py` gate G2 requires that same string to contain `Contingencies: K1..K12 …`.

No value satisfies both, so C6-CERT will report NOT_CERTIFIED on G2. Options:
- (a) a separate task on the protected path `skills/change-assurance/` that teaches the certifier to read the statement from the indexed decision-record file;
- (b) accept a documented deviation for this change.

## Useful commands

```sh
.venv/bin/python skills/agent-workflow/validate_handoff.py WORKFLOW_HANDOFFS/m0-tauri-scaffold/plan.r2.json --check-files
npm run lint && npm run format:check && npm run typecheck && npm run build
cargo build --manifest-path src-tauri/Cargo.toml
```
