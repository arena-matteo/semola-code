# m0-tauri-scaffold: THINK r2, change CR-001 (restore the mobile icon sets)

**Kind:** `change_request`.

**Trigger:** owner message of 2026-12-04, replying to the S2 summary: "mobile isn't target per il momento, non e` detto che non sara` prevista una versione mobile. Sistemo questo e poi vai di S3" (verbatim). Step S2 (PASS) had deleted `src-tauri/icons/android` and `src-tauri/icons/ios` after running `tauri icon`.
- Observed: only the desktop icon sets are kept.
- Expected: keep the mobile sets too, so that a future mobile target does not require regenerating them.

## Impact (C2)

- **affected_paths:** `src-tauri/icons`.
- **Completed steps touching it:** S2 (paths `src-tauri`). S2 is reopened and re-verified by C4-VERIFY (criterion AC2). S1 and S3 are untouched.
- **Invariants:**
  - The desktop icon files listed in `tauri.conf.json` stay byte-identical. A pin check uses SHA-256.
  - `cargo build` and the front-end gates stay green.
- **expected_collateral:** the paths of the still-pending steps S4–S6 (`package.json`, `package-lock.json`, `vitest.config.ts`, `src`, `src-tauri/src`, `docs/DEPENDENCIES.md`, `README.md`, `CHANGELOG.md`). The certifier counts every report made against the new plan when it checks the blast radius (G8), and those steps legitimately change these paths.

## Approach

1. Run `npx tauri icon src-tauri/icons/app-icon.svg --output <temp dir>` with the CLI pinned at 2.13.0.
2. Copy only `android/` and `ios/` into `src-tauri/icons/`.

Desktop files are not rewritten, so the invariant holds by construction. The pin check proves it.

## Insertion (C3)

`immediate`: the change fixes the completed step S2, so the added steps C1–C5 run before the pending S4–S6. C6-CERT runs last, because the certifier also needs PASS reports for S4–S6 on plan r2.

## Safety net (C4)

- **Suite `m0-scaffold`:** `bash WORKFLOW_HANDOFFS/m0-tauri-scaffold/change/checks/run_suite.sh`. Checks: ui-build, rust-build, lint, format-check, typecheck, desktop-icons.
- **Steps:** C1-PIN creates the suite. C2-BASE runs it before the change, C5-POST after it.

## Risk

Approval-gate level **MEDIUM**: a change-assurance plan, about 40 new binary files. The HIGH trigger "more than 10 files" applies only if generated icons count as files changed. They do, so treat the plan as **HIGH**: one human acknowledges the trigger.

**Rollback:** `git rm -r src-tauri/icons/android src-tauri/icons/ios`. The baseline run proves the pre-change state.

## Known template defect

`validate_handoff.py` requires `payload.decision_record` to be an artifact ID (pattern `[A-Za-z0-9._-]`). `certify_change.py` gate G2 requires that same string to contain `Contingencies: K1..K12 …`. No value satisfies both. This plan follows the validator, which `skills/agent-workflow/SKILL.md` gives precedence. **G2 will therefore FAIL**, and the verdict will be NOT_CERTIFIED until the owner decides how to proceed. Options:
- (a) fix the certifier so it reads the statement from the indexed decision-record file, as a separate task on protected paths;
- (b) accept a documented deviation.

Contingencies: K1..K12 apply as written in change-assurance
