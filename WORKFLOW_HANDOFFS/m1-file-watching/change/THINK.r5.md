# m1-file-watching — change CR-001 (revision 5): macOS watch tests

Kind: fix. Baseline: `plan.r4.approved.json` (revision 4) and its PASS reports S1–S9.

## Trigger

On 2026-12-12 the CI of PR #52 (m1-language-registry) failed on macOS in two tests of `semola-watch`.
A CI run of `env/dev` (workflow_dispatch, run 48986182856, without m1-language-registry) failed the same way, so
the failure belongs to m1-file-watching, not to the new task:

- `watch_reports_created_modified_and_removed_inside_a_root` (lib.rs:563): after `a.txt` is created, then written
  again, the batch holds `a.txt Created` where the test expects `Modified`;
- `watch_an_outside_file_alone_and_change_the_set` (lib.rs:619): `f.txt`, created just before the watch, is written
  and reported as `Created` instead of `Modified`.

Observed: on macOS the second write of a file created moments earlier arrives as `Created`. Expected by the tests:
`Modified`. Both passed on macOS for PR #50 on 2026-12-11 (same runner image `macos-26-arm64` 20261207.0551.1), and a
re-run of the failed job failed again: the outcome depends on timing, now consistently on the runner.

## Evidence

- FSEvents keeps the flags of a path for a while and reports them together: a file created and then modified within
  that window carries both `ItemCreated` and `ItemModified`, and notify reports it as a creation.
- The app does not depend on the kind: `documents.filesChanged` treats every change that is not `removed` as a
  change of the file on disk (reload when clean, the bar when dirty), and the explorer refreshes the folder either
  way. So the app behaves correctly on macOS; only the tests are stricter than the platform.
- Linux (inotify) and Windows (ReadDirectoryChangesW) report the write as a modification; the tests keep checking that
  exactly there.

## Decision

Fix the tests, not the crate: on macOS a write may be reported as `Created` or `Modified`; everywhere else it must be
`Modified`. A helper `written(changes, path)` in the tests module expresses it, with a comment naming FSEvents.
Creation and removal checks stay as they are.

- Affected path: `src-tauri/crates/watch/src/lib.rs` (tests module only).
- Invariants: the crate's behaviour (non-test code) is unchanged; the other 3 watch tests and every other check unchanged.
- Reopened steps: S1, S2 and S6, whose paths include `src-tauri/crates`; re-verified by `npm run verify` (AC1, AC2, AC7).
- Insertion: `new_milestone` (every r4 step is complete; the fix follows S9).
- Steps: F1-BASE (the suite script and the baseline run), F2-CHANGE (the tests), F3-CI (branch, PR into env/dev, CI
  green on Ubuntu, macOS and Windows), F4-VERIFY (S1, S2, S6), F5-POST (the same suite), F6-CERT (certificate). Then
  squash-merge, after which the m1-language-registry PR takes env/dev and runs CI again.
- Suite `watch-fix`: every test of `cargo test -p semola-watch` by name, plus `verify` (`npm run verify`). Run on Linux
  locally; macOS is proven by the CI of F3-CI.
- Rollback: revert the squash commit; the tests go back to the strict form.

Contingencies: K1..K12 apply as written in change-assurance
