# m1-terminal-backend — change CR-002, revision 5: the limit of closing the app

Kind: fix. Baseline: `plan.r4.approved.json` (revision 4) and its PASS reports L1–L3. THINK r4 stays valid except the 1 s of its decision 2.

## Trigger

CI of PR #81 (2026-12-16, run 49782985003), macOS: `pty_kill_all_waits_for_a_terminal_already_being_ended` failed, the shell was still alive when `kill_all` returned. Everything else passed, the tests of revision 4 included. The approved plan says 1 s, so it needs a new revision (K9). Told of the cause, the risk and the proposal of 3 s, the owner answered "approvo".

## Evidence (`evidence/L4.macos-limit.txt`)

- A shell that ignores the hang-up ends about 0.7 s after the kill: 500 ms of grace, up to 200 ms inside portable-pty's forced end, then the signal. Measured on Linux: at most 0.71 s idle, 0.77 s on a busy machine. The limit of 1 s leaves 0.3 s.
- In the failed run the test ended about 1.2 s after the tests started, which fits a limit reached. The time of the forced end on macOS was not measured: this is the likely cause, not a proven one.
- Before revision 4 the limit was the same, but the waiter held the lock `ended` until the shell was collected, so `kill_all` waited past its limit without saying so. Revision 4 made the limit real.

## Decisions

1. **`KILL_ALL_WAIT` is 3 s**, about four times the measured forced end. It is only a limit: `kill_all` returns as soon as every program has been collected, a few milliseconds with normal shells and about 0.7 s with one that ignores the hang-up. Only a program that never ends makes the app wait the 3 s.
2. **Test** (unit, with a fake program as in revision 4): a program that ends 1.5 s after it is asked to is waited for by `kill_all`. It fails with 1 s on macOS and Linux. On Windows `kill_all` does not wait, so the test is for macOS and Linux.
3. **Docs.** docs/ARCHITECTURE.md and the CHANGELOG entry of CR-002 name the new limit.

## Alternatives not chosen

- 2 s: less than twice the 1.1 s that the slowest macOS runs may need.
- Shorten the grace time: less time for a shell to save its history.
- Repeat the CI until it passes: the shell could stay behind on a user's Mac.

## Impact (C2)

- **affected_paths:** `src-tauri/crates/pty/src/lib.rs`, `docs/ARCHITECTURE.md`, `CHANGELOG.md`.
- **expected_collateral:** `WORKFLOW_HANDOFFS/m1-terminal-backend/evidence`, `WORKFLOW_HANDOFFS/m1-terminal-backend/REQUEST.md`.
- **Removed:** the pending L4–L7, superseded by M4–M7. The owner's check of L4 stays on record; only its third point is repeated.
- **Reopened:** S1–S4, K2, K3, K5, L2 and L3, re-verified by M5-VERIFY.
- **Invariants:** as in revision 4.

## Safety net (C4)

Suite `terminal-end`, unchanged, before (M1) and after (M6). No check is removed.

## Insertion (C3)

`new_milestone`: M1–M7 follow L3.

## Risk

HIGH, as for revision 4. Rollback: revert the squash commit of PR #81.

Contingencies: K1..K12 apply as written in change-assurance
