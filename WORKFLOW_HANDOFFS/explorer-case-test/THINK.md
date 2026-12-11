# THINK: explorer-case-test

## Evidence (2026-12-11, `env/dev` ee003e4)

- CI run 48771623315 (PR #36, `arch-core-crate`) failed on `verify (macos-latest)` and `verify (windows-latest)` in one test, `workspace::tests::lists_folders_first_ignoring_case_with_hidden_flags` (`src-tauri/src/workspace.rs`):
  - expected `[".git", "Alpha", "zeta", ".env", "A.txt", "a.txt", "b.txt", "Makefile"]`;
  - listed `[".git", "Alpha", "zeta", ".env", "A.txt", "b.txt", "Makefile"]`.
- The fixture writes `A.txt`, then `a.txt`. On a case-insensitive file system (macOS APFS and Windows NTFS by default) the second write opens the first file, so the folder holds one file, still named `A.txt`.
- The test came with T20 (PR #30, fcd87b9), merged while the Actions quota was used up, with every CI job reproduced locally on Linux only. It is unchanged by `arch-core-crate` and fails on `env/dev` as well. `list_dir` itself is right: it lists what the folder holds.

## Decisions

1. **Fix the test, not the code:** after writing the fixture, the test reads the folder. If it holds no `a.txt`, the file system ignores case and `a.txt` is dropped from the expected list. On a case-sensitive file system the test is unchanged and still checks that `A.txt` sorts before `a.txt`.
2. **Scope:** `src-tauri/src/workspace.rs` (tests only). No CHANGELOG entry: nothing the user sees changes.
3. **Order:** this task merges into `env/dev` first. `arch-core-crate` then merges `env/dev` into its branch, and PR #36 runs CI again.

## Deviations

- None from the roadmap. The task exists because T20 was merged without macOS and Windows CI (owner exception for the quota).

## Risk

LOW: one test in one file; no product code.

## Contingencies

- If another test fails on macOS or Windows in the same run, it is fixed in this task only if it is also a test-only, file-system-portability fix; otherwise the step is BLOCKED and the owner decides.
