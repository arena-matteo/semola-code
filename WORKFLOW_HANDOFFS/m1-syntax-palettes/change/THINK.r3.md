# m1-syntax-palettes — change CR-001 (revision 3): certificate fixes and a regression test

Kind: change_request. Baseline: `plan.r2.approved.json` (revision 2) and its PASS reports S1–S6 and F1–F7.

## Trigger

The dry run of `certify_change.py` on `change/change-record.r2.json` after F7-POST (2026-12-13) gave **NOT_CERTIFIED**:

- G5: "F5-VERIFY: re-verification of S1…S5 predates the change". F6-CHECK (the owner's check and CI) has the role `change` and ran after F5-VERIFY, so the re-verification is older than the last change step.
- G8: "F3-CHANGE: changed src/lib/editor/syntax.ts, outside the analyzed impact". `categoryOfClass` and `categoryAt` were added to `syntax.ts`, which the r2 impact did not list.

Change assurance (K5) forbids patching the r2 record or plan: this revision adds a short cycle after F7 whose certificate closes CR-001. F8-CERT of revision 2 (pending) is superseded by F13-CERT.

The owner's check (F6) also suggested a useful regression test: the two first impressions (Dark in the tab turning the whole app dark, opening Settings or Syntax Colors hiding the side bar) were not reproduced, and a workbench test can keep it so.

## Decisions

19. **Regression test** `src/app/syntax-colors-workbench.test.ts`: in the mounted workbench with the real settings store, opening Settings and then Syntax Colors keeps the side bar; Light/Dark in the tab writes no setting and leaves the app's scheme and theme as they were; the preview takes the chosen variant.
20. **Impact** (record r3): the paths CR-001 changed (r2's list plus `src/lib/editor/syntax.ts`) and the new test file.
21. **Order**: the re-verification (F11-VERIFY, role `verify`) follows the last change step (F10-CHANGE); the owner's check and CI of revision 2 stay as they are (F6-CHECK, done).
22. **Suite** `palettes-ux` gains the new test file (it is absent from the baseline and new in the post run).

## Impact (C2)

- **affected_paths:** `src/app/SyntaxColorsView.svelte`, `src/app/style/palette-import.ts`, `src/lib/editor/syntax.ts`, `src/app/contributions/workbench/locales`, `src/app/contributions/reference`, `src/app/syntax-colors.test.ts`, `src/app/style/palette-import.test.ts`, `src/app/syntax-colors-workbench.test.ts`, `README.md`, `CHANGELOG.md`.
- **Reopened:** S1–S5 and F2–F5 (their paths include an affected path), re-verified by F11-VERIFY after F10-CHANGE.
- **Invariants:** as revision 2; no product behavior changes in this revision (a test only).

## Insertion (C3)

`new_milestone`: every revision 2 step up to F7 is complete; F8-CERT (pending) is removed and superseded; F9–F13 follow F7.

## Risk

Unchanged (HIGH for the task's file writes; this revision adds a test only). Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
