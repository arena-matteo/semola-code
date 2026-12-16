# m1-terminal-backend — change CR-002 (revision 4): a killed terminal never blocks

Kind: fix. Baseline: `plan.r3.approved.json` (revision 3) and its PASS reports.

## Trigger

CI of PR #80 (2026-12-16, run 49756060067, first attempt): on macOS `pty_kill_ends_the_program_with_an_exit` hung; after 20 minutes the run was cancelled to read its log (`evidence/CR-002.macos-hang.txt`). The PR does not touch `src-tauri`; the second attempt and the next run passed. It is the test that had failed once on PR #78, the trigger of CR-001.

## Evidence (`env/dev` 8300495)

- **In the code, certain.** `Session::collect` (`src-tauri/crates/pty/src/lib.rs`), after the forced end, calls `child.wait()` while it holds the lock `ended`. If the program is not collected, the lock is never released. `kill_all` then stops in `wait_ended` at `lock(&self.ended)`: its limit of 1 s covers only the wait that comes after. `kill_all` runs when the main window closes, when the app exits and when `Terminals` is dropped, so the app would not close. Before CR-001 the same case only left the `Exit` missing: the test failed after 60 s instead of hanging.
- **Why the program is not collected, likely and not proven.** `kill` closes the flow gate, so the reader stops reading, while the master closes only after the program is collected. On macOS a program that ends waits for its terminal's output to be read. With output left unread the program waits for the reader and the reader for the program; `SIGKILL` does not help a program that is already ending. The test kills the shell right after its first bytes, when more may be on their way. On Linux a program does not wait, and the tests never hung there.
- CR-001 itself was right (a shell that ignores the hang-up was reproduced) but did not cover this case; its THINK said that the macOS failure had not been reproduced.

## Decisions

1. **After a kill the reader reads on and drops what it reads**, until the terminal's output is over. The program can always finish, and nothing more reaches the panel, as today. On every system: Windows too asks to keep reading while its pseudo console closes.
2. **No lock is held during a wait, and closing the app always has a limit.** The waiter thread looks at the program every 5 ms, also after the forced end, and takes the lock `ended` only for each look and for the forced end (at most about 0.2 s). `kill_all` keeps its limit of 1 s, which now holds also if a program never ends; in that case the app closes and leaves it to the system.
3. **Tests**, before the fix:
   - a program killed while its output is not read (flow control paused) ends, its `Exit` within 5 s (the three systems);
   - twenty shells, each killed right after its first output, all end, each `Exit` within 5 s (macOS and Linux): the rare case, many times;
   - `kill_all` returns within 2 s with a child that never ends, a fake one (unit test; fails on today's code on every system).
   A failing test must not hang the CI: it gives up on its terminals instead of dropping them.
   The tests are pushed alone first and run on macOS with today's code. If the first two pass there, the likely cause above is not confirmed: the Executor stops and tells the owner before changing the code.
4. **Docs.** docs/ARCHITECTURE.md (the `semola-pty` row) and CHANGELOG (Fixed). No README change.

## Alternatives not chosen

- Only release the lock: the app would close, but on macOS the `Exit` could still be missing and the shell stay behind.
- Close the master as soon as the terminal is killed: a program that is still writing its last text (a shell saving its history) would be cut off before its grace time.
- A time limit on the CI tests only: it would hide the defect.

## Impact (C2)

- **affected_paths:** `src-tauri/crates/pty/src/lib.rs`, `src-tauri/crates/pty/tests/pty.rs`, `docs/ARCHITECTURE.md`, `CHANGELOG.md`.
- **expected_collateral:** `WORKFLOW_HANDOFFS/m1-terminal-backend/evidence`, `WORKFLOW_HANDOFFS/m1-terminal-backend/REQUEST.md`.
- **Reopened:** S1, S2, S3, S4, K2, K3 and K5, re-verified by L5-VERIFY after the owner's check (L4).
- **Invariants:** the IPC contract, the gateway and the front end; the public functions of `semola-pty`; one `Exit` after the last `Data`; `kill` returns at once; the grace time and the forced end of the shell only (CR-001); flow control of a running terminal.

## Safety net (C4)

Suite `terminal-end` (`change/checks/run_suite.sh`, unchanged), before (L1) and after (L6). No check is removed.

## Insertion (C3)

`new_milestone`: every revision 3 step is complete and merged; L1–L7 follow K7.

## Risk

HIGH, as for CR-001: the code ends processes by force and runs when the app closes. The set of processes it can end does not change. Until this change is merged, PR #79 is not to be promoted to main. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
