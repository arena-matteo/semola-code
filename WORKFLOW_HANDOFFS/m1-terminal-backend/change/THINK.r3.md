# m1-terminal-backend — change CR-001 (revision 3): a shell that ignores the hang-up

Kind: fix. Baseline: `plan.r2.approved.json` (revision 2) and its PASS reports S1–S5.

## Trigger

CI of PR #78 (2026-12-15, run 49551700810, first attempt): on macOS `pty_kill_ends_the_program_with_an_exit` timed out after 60 s waiting for the exit of a killed shell. The same commit passed at the second attempt. The owner asked for a plan and chose that the forced end concerns **only the shell** ("ok, solo la shell, prepara il piano dopo il merge").

## Evidence (`env/dev` 661b706)

- `src-tauri/crates/pty/src/lib.rs` `Session::kill` calls the killer cloned from the child. In portable-pty 0.9.0, on macOS and Linux, that killer (`ProcessSignaller`) sends one `SIGHUP` and nothing else; the child's own `kill` sends `SIGHUP`, waits up to 200 ms and then uses `SIGKILL`, but the child belongs to the waiter thread, blocked in `wait`.
- Reproduced on Linux with a small program on `semola-pty`: a shell with `trap '' HUP` is alive 4 s after `kill` and no `Exit` comes; a normal shell ends in about 1 ms. With a shell that ends and a child of it that ignores the hang-up, the `Exit` comes at once.
- The macOS failure itself was not reproduced. The shell had just started (bash, its first bytes on the screen), so a hang-up lost or put off during its start is likely, not proven. Either way the shell was alive and nothing ended it.
- What the user sees: after Kill Terminal the back end has already forgotten the terminal, so its input is refused, while the panel still waits for the `Exit` that would let a key start a new shell. When the app closes, the shell stays alive in the background.

## Decisions

1. **Hang-up first, then force, for the shell only (macOS and Linux).** `kill` sends `SIGHUP` at once, as today, and returns. The waiter thread keeps the child: it sleeps until it is told that the terminal is being ended or that the output is over, gives the shell a grace time of 500 ms to end by itself, then calls the child's own `kill` of portable-pty (a second `SIGHUP`, up to 200 ms, `SIGKILL`) and collects its code. The whole takes less than a second. Because the thread that collects the child is the one that forces it, the signal can never reach another process that got the same number. No new dependency and no `unsafe`. Programs started by the shell get no signal from the app (owner's choice): the system still hangs up the ones in the foreground when the shell ends, and one that ignores it, such as with `nohup`, stays alive.
2. **Closing the window or the app waits for the shells.** `kill_all` sends the hang-up to every shell, then waits until each one is collected, with one time limit of 1 s shared by all, so the app does not exit before the forced end. Terminals already being ended by `kill` are kept in a list until they end and are waited for too. With normal shells the wait is a few milliseconds. The returned count stays the number of running terminals.
3. **Tests** (`tests/pty.rs`, macOS and Linux): a shell that ignores the hang-up ends after `kill`, its `Exit` within 5 s; `kill_all` with three of them returns within 2 s and none is alive; `kill` followed at once by `kill_all` leaves none alive; a shell that handles the hang-up has the time to run its own handler; a child that ignores the hang-up is alive after the shell ends (the test then ends it). The first three fail on the code of today.
4. **Docs.** docs/ARCHITECTURE.md (the `semola-pty` row) and CHANGELOG (Fixed). No README change.

Windows does not change: there the program is already ended by force (`TerminateProcess`) and the waiter must collect it before the pseudo console closes.

## Alternatives not chosen

- Force the shell and every program it started (its process group or session): nothing is left behind, but programs left running on purpose would end too. The owner chose the shell only.
- `SIGKILL` at once: shells could not save their history.
- `libc` or `nix` to signal by number: a new direct dependency, `unsafe` code with `libc`, and a signal that could reach another process.

## Impact (C2)

- **affected_paths:** `src-tauri/crates/pty/src/lib.rs`, `src-tauri/crates/pty/tests/pty.rs`, `docs/ARCHITECTURE.md`, `CHANGELOG.md`.
- **expected_collateral:** `WORKFLOW_HANDOFFS/m1-terminal-backend/evidence`, `WORKFLOW_HANDOFFS/m1-terminal-backend/REQUEST.md`.
- **Reopened:** S1 and S2 (`src-tauri`), S3 (docs and CHANGELOG), S4 (`src-tauri/crates/pty`), re-verified by K5-VERIFY after the owner's check (K4).
- **Invariants:** the IPC contract, the gateway and the front end; the public functions of `semola-pty`; one `Exit` after the last `Data`, with the code of a program that ends by itself; `kill` returns at once; flow control; Windows.

## Safety net (C4)

Suite `terminal-end` (`change/checks/run_suite.sh`): the `semola-pty` unit and integration tests by name, and `npm run verify` as one check. Baseline before the change (K1), the same suite after (K6). No check is removed.

## Insertion (C3)

`new_milestone`: every revision 2 step is complete and merged; K1–K7 follow S5.

## Risk

HIGH: the app ends processes by force. Only the shells it started itself, through the handle of the child. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
