# m1-suggest-save-format — change CR-001 (revision 2): detect the language again on each save

Kind: change_request. Baseline: `plan.r1.approved.json` (revision 1) and its PASS reports S1–S5 (merged in PR #74, squash 256ddf9).

## Trigger

At the S5 check the owner created an empty file `dati` with New File, typed JSON and saved: no suggestion. The log: `doc.language {"id":"text","by":"plain"}` at open, four saves, no other detection. Closing and reopening the file gave `json` by `sniff` and the bar. Detection runs on open, reload and Save As to another name only (`documents.ts` save: `path !== doc.path ? detectDocumentLanguage(...) : {}`), so a file created empty and then filled keeps plain text, and the suggestion, which reads the detected language, has nothing to offer. Owner: plan the change today, implement it tomorrow (REQUEST.md, CR-001).

## Evidence (`env/dev` 256ddf9)

- `src/lib/editor/documents.ts` `save`: detection only when the path changes; `detectDocumentLanguage(path, text, override)` applies, in order, the session choice, `files.associations`, detection, then the learned corrections, and logs `doc.language {id, by}` every time.
- `redetectLanguages()` already re-runs detection for every open document (used when associations or learning change) and updates only a document whose language or step changed.
- `src/app/commands/files.ts` calls `saveFormat.saved(id)` after the "saved" outcome, so the suggestion reads the document as updated by `save`.
- Tests: `documents.test.ts` (save, Save As detection), `save-format-workbench.test.ts` (opens files that already hold their text).

## Decisions

8. **Detect again on every save.** After a successful save of a document that is not large, its language is detected again from the saved text with the same function and the same session choice (`detectDocumentLanguage(path, text, languageOverride)`); Save As keeps its current rule (a new name detects without the session choice). The document is updated only when the language or the step changes, and `doc.language` is logged only then (no log on every Ctrl+S).
9. **User choices stay.** Because the detection order puts the session choice, `files.associations` and the learned corrections first, a language the user chose never changes on save; a file with a known extension keeps it (`.json` stays JSON). Only a language found by content (plain, sniff, shebang, heuristics, fallback) can change, which is the case of a file filled after it was opened.
10. **Order with the suggestion.** The language is updated before `save` returns "saved", so the bar after Ctrl+S already reads the new language (no change to `save-format.ts`).
11. **Tests.** `documents.test.ts`: an empty file opened as plain text, text typed, saved: JSON by sniff, one `doc.language` log; saved again: no new log; a session choice and an association stay after a save. `save-format-workbench.test.ts`: an empty file, JSON typed in the editor, Ctrl+S: the bar offers `data.json`.
12. **Docs.** README (Languages: also detected again on each save; the suggestion's note) and CHANGELOG.

## Impact (C2)

- **affected_paths:** `src/lib/editor/documents.ts`, `src/lib/editor/documents.test.ts`, `src/app/save-format-workbench.test.ts`, `README.md`, `CHANGELOG.md`.
- **expected_collateral:** `WORKFLOW_HANDOFFS/m1-suggest-save-format/evidence`, `WORKFLOW_HANDOFFS/m1-suggest-save-format/REQUEST.md`.
- **Reopened:** the completed steps whose paths include an affected path (S1, S2, S3 with `src`; S4 with README and CHANGELOG), re-verified by C5-VERIFY after the owner's check (C4).
- **Invariants:** the IPC contract (43 commands, `rename_file`, `save-format.json`); the suggestion's decision table; the Never list and its file; the setting; a user's language choice (session, association, learned) never changed by a save; `doc.language` payload `{id, by}`; IT and EN parity.

## Safety net (C4)

Suite `save-format` (`change/checks/run_suite.sh`): every test of `src/lib/editor/save-format.test.ts`, `src/app/save-format-workbench.test.ts`, `src/lib/editor/documents.test.ts` and `src/lib/editor/language.test.ts`, by name (Vitest JUnit), plus `npm run verify` as one check. Baseline before the change (C1), the same suite after (C6). No check is removed.

## Insertion (C3)

`new_milestone`: every revision 1 step is complete and merged; C1–C7 follow S5.

## Risk

Unchanged for the task (HIGH: IPC contract, renames files). This change touches no IPC, no file on disk beyond the save that already happens; it can change the colors of a file after a save (when its content now says another language), which is the purpose. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
