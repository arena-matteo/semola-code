# m0-tauri-scaffold: resume note (updated 2026-12-04, end of session)

This is a resume summary, not a contract. The canonical files are the JSON envelopes listed below.

## Where we are

- **Branch:** `chore/m0-tauri-scaffold`. `main` (with PR #1 and PR #2) is merged into it **locally**. The last push was refused by the pre-push hook bug (see step 0), so origin is 3 commits behind. No PR is open yet: it opens after the task's last step.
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

0. **First, fix the `pre-push` hook (new small task, protected path `.githooks/`, needs owner approval).**
   - Problem: when a remote branch already exists, the hook checks `remote..local`. That range includes commits already published on `origin/main`, such as GitHub's squash commits, whose committer is `GitHub <noreply@github.com>`, so the hook refuses the push.
   - Fix: also exclude everything reachable from remote-tracking refs (`--not --remotes`) in both cases.
   - Then run `git push` on this branch. Three local commits are waiting: the merge of `main`, the squash commit `2cd7607` from `main`, and this note.

1. **Owner:** review `PLAN.r2.md`, then approve r2, acknowledging the HIGH trigger (more than 10 generated icon files).
2. **Executor:** create `plan.r2.approved.json` with the real approval, run the preflight (`validate_handoff.py … --require-approved-plan`), then run **C1-PIN** only.
3. Then, one invocation each: C2-BASE → C3-CHANGE → C4-VERIFY → C5-POST → S4 → S5 → S6 → C6-CERT.
4. After C6-CERT: push, open a PR with the criteria checklist (AC1–AC6, CR1, REG1), and squash-merge into `main` once the owner approves.
5. Next roadmap task: `m0-portable-data-dir` (T02).

## Template defect: resolved (2026-12-04)

The owner chose option (a). Task `fix-certifier-decision-record` (PR #2, merged into `main` and merged into this branch) taught `certify_change.py` gate G2 to read the `Contingencies:` statement from the decision-record artifact named by `payload.decision_record`. Template version 1.5.1; the master template at `~/Documents/workspace/agent-workflow` has the same fix.

Checked: on this plan r2 (`decision_record` = `A4` → `change/THINK.r2.md`) the statement is found and G2 passes. The "Known template defect" paragraph in `change/THINK.r2.md` is now outdated. It stays unchanged, because drafts are immutable; this note supersedes it.

## Useful commands

```sh
.venv/bin/python skills/agent-workflow/validate_handoff.py WORKFLOW_HANDOFFS/m0-tauri-scaffold/plan.r2.json --check-files
npm run lint && npm run format:check && npm run typecheck && npm run build
cargo build --manifest-path src-tauri/Cargo.toml
```
