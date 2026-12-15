# m0-editor-core — change CR-001 (revision 3): overlapping saves of one file

Kind: fix. Baseline: `plan.r1.approved.json` (revision 1, schema 1.0) and its PASS reports S1–S5. The plan of this change is revision 3, schema 2.0 (converted with `wf migrate` from an unpublished 1.0 draft r2, so that the owner's approval is bound to the plan's content).

## Trigger

At the S5 check of `m1-suggest-save-format` (2026-12-14) the owner held Ctrl+S on an empty file: about 15 `write_file` calls in 3 s; two overlapped and one ended with `NotFound`. AC1 of this task promised an atomic save that leaves the old file whole on failure; that still holds (the file stayed whole), but a save the user asked for failed and showed an error.

## Evidence (`env/dev` 73870eb)

- `src-tauri/crates/core/src/fsutil.rs` (moved here from `src-tauri/src/fsutil.rs` by A1 arch-core-crate): `AtomicFile::create` names the temporary file `.<name>.tmp-<pid>[-<tag>]`, one name per process and target. Two writes of the same target at the same time share it: the second `File::create` truncates the first's file, the first `rename` moves it away, the second `rename` finds nothing (`NotFound`) and its cleanup removes nothing. The same helper serves `write_file`, large-file saves (`semola-files` `large.rs`), settings, palettes and workspace files.
- `src/lib/editor/documents.ts` `writeTo`: every `save` calls `files.writeFile` at once; nothing waits for a save of the same document still in progress, so two writes can also land in the wrong order (older text last).
- Tests: `fsutil_atomic_write_*` (create and replace, pieces and drop, permission bits); `documents.test.ts` save tests ("stays dirty when typing continued during the save").

## Decisions

1. **A temporary name per write.** `AtomicFile::create` adds a process-wide counter to the name: `.<name>.tmp-<pid>-<n>[-<tag>]` (`AtomicU64`, relaxed). Two writes never share a temporary file; the last `rename` wins, each one atomic. Nothing else in the helper changes (permissions, sync, cleanup on failure and on drop).
2. **One save at a time per document.** In `documents.ts` a save of a document waits for that document's save in progress; saves that arrive while one is waiting collapse into one, which writes the latest text (`texts.latest`) when its turn comes. Each caller gets the outcome of the write that covered its text. The order on disk is the order of the saves, so the newest text is always the last written. Save As to another path follows the same queue.
3. **Tests.** Rust (`semola-core`): eight threads writing the same file 50 times each end without errors, the file holds one of the written texts, and no temporary file is left. Vitest (`documents.test.ts`): two saves started together make two sequential `write_file` calls (the second starts after the first resolves) with the newest text last; five quick saves make at most two writes; a failed save in the queue reports its error and the next one still runs.
4. **Docs.** CHANGELOG (Fixed). No README change (no visible behavior besides the missing error).

## Impact (C2)

- **affected_paths:** `src-tauri/crates/core/src/fsutil.rs`, `src/lib/editor/documents.ts`, `src/lib/editor/documents.test.ts`, `CHANGELOG.md`.
- **expected_collateral:** `WORKFLOW_HANDOFFS/m0-editor-core/evidence`, `WORKFLOW_HANDOFFS/m0-editor-core/REQUEST.md`.
- **Scope extension (K8):** revision 1 allowed `src-tauri/src` and `src`; the atomic write now lives in `src-tauri/crates/core` (A1). Revision 3 adds `src-tauri/crates/core/src/fsutil.rs` to `scope.allowed_paths`, a change to `semola-core` that ARCHITECTURE reserves to the owner's approval: approving this revision authorizes it (recorded in `scope.constraints`).
- **Reopened:** the completed steps whose paths include an affected path (S3, S4 with `src`; S5 with CHANGELOG), re-verified by E6-VERIFY after the owner's check (E5).
- **Invariants:** IPC contract unchanged (commands, payloads, errors); `atomic_write` and `AtomicFile` signatures unchanged; the old file left whole when a write fails; Unix permission bits kept; the leftover temporary file removed on failure and drop; the document's dirty state and `lastWrite` (no "changed on disk" for its own writes); `file.save` events.

## Safety net (C4)

Suite `atomic-save` (`change/checks/run_suite.sh`): the `semola-core` tests by name (`cargo test -p semola-core`), every test of `src/lib/editor/documents.test.ts` and `src/app/save-format-workbench.test.ts` by name (Vitest JUnit), and `npm run verify` as one check. Baseline before the change (E1, `runs/baseline.r3.json`), the same suite after (E7, `runs/post.r3.json`). No check is removed.

## Insertion (C3)

`new_milestone`: every revision 1 step is complete and merged; E1–E8 follow S5.

## Risk

HIGH: a change to `semola-core` used by every file write of the app. The change is limited to the temporary name and to the order of saves of one document; the regression suite covers the helper's other behaviors. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
