# m1-terminal-panel — change CR-003, revision 7: a slow start must not lose the console's question

Kind: fix. Baseline: `plan.r6.approved.json` (revision 6) and its PASS reports.

## Trigger

The Windows end-to-end check of the terminal (`terminal.py --input`) failed in 2 of 6 CI attempts on 2026-12-23: the shell showed nothing for more than 70 seconds. The owner chose to handle it as its own task before T31.

## Evidence

**Read in the code**

1. `portable-pty` 0.9.0 always opens the Windows console with `PSUEDOCONSOLE_INHERIT_CURSOR` (`src/win/psuedocon.rs`). With that option the console asks where the cursor is (`ESC[6n`). The Rust tests of `semola-pty` already answer that question by themselves (`tests/pty.rs`, `until`).
2. In the app the answer comes from xterm, through `onData` and `TerminalSession.input()`. `input()` drops everything unless the state is `running`.
3. The state becomes `running` only when the spawn call has returned, while Rust may send output before that (the code says so, and keeps the acknowledgements for later, but not the input).

**Reproduced** with the real `TerminalSession` and the real xterm in a copy of the code, against a fake console that shows its prompt only after the answer:

| Question arrives | Today's code | With decision 1 |
| --- | --- | --- |
| after the spawn call returned | prompt shown | prompt shown |
| before the spawn call returned | nothing shown; only the test line is written | prompt shown |

The 174 existing tests of the terminal, its workbench and the layout pass with decision 1 in the copy.

**Seen in CI**, same app and same runner image: in both failures the app was ready after 11 s and 18 s, in the measured successes after 7-8 s. `terminal.testInput` was logged, which needs some output on the screen, yet the check counted 0 characters: the only output was escape sequences, which the check leaves out.

**Not proven yet:** that the two CI failures had this cause. No failing run kept the terminal's raw log. Decision 4 settles it on Windows.

## Decisions

1. **Input that arrives while the shell is starting is kept** and sent, in order and in one write, as soon as the shell runs, before `ready`. It is forgotten when a start begins, so nothing passes from one shell to the next. The key that restarts an ended shell is still not sent to it (owner's decision of revision 1).
   Visible effect: keys typed in the instant before the shell is ready are no longer lost.
2. **The size is checked again when the shell runs:** if the screen changed while the shell was starting, the new size is sent. Same cause, same place.
3. **The check says what it saw.** When `terminal.py` fails it also prints the app's events and the last raw lines of the terminal's log, with escape sequences visible. The data are the check's own folder; the line is unchanged when it passes.
4. **Proof on Windows, on two trial branches never merged.** Both hold decision 3 and a delay of 1.5 s after the spawn call in `src/lib/ipc/terminal.ts`, which makes every computer a slow one:
   - `trial/terminal-slow-today`: today's `session.ts`. The Windows check must fail, with `ESC[6n` in the raw log and no answer written.
   - `trial/terminal-slow-fixed`: the corrected `session.ts`. The Windows check must pass.
   CI is started by hand on each. Results in `evidence/T3.trial.txt`; both branches are then deleted.
   **If the first one does not fail in that way, the cause is another:** the Executor stops and tells the owner (K9).
5. **Tests** in `session.test.ts`: the question before the spawn returns, order with what `ready` types, nothing carried over after a failed start, the size. Each is run on today's code first and those of a defect must fail there (`evidence/T2.before.txt`). No existing test is changed.
6. **Docs:** one entry in `CHANGELOG.md` and one sentence in `docs/ARCHITECTURE.md`.
7. **Independent review** of the changed files, recorded in `review/`, from revision 7 on.

No check by hand from the owner: the owner's computer is a Mac, where the console does not ask this question; the proof is on Windows in CI.

## Alternatives not chosen

- Retry the CI check, or a longer timeout: hides a terminal that stays blocked for a user.
- Hold the output in Rust until the spawn call has returned: changes the back end and the order of events for every system.
- Answer the question in Rust: Rust does not know the cursor's place, and xterm's answer would be a second one.
- A patched `portable-pty` without the option: a fork to maintain.

## Impact (C2)

- **affected_paths:** `src/lib/terminal`, `scripts/e2e`, `CHANGELOG.md`, `docs/ARCHITECTURE.md`.
- **expected_collateral:** `evidence`, `review` and `REQUEST.md` of this task.
- **Reopened:** every completed step whose paths include an affected path (list in the change record), re-verified by T6-VERIFY.
- **Invariants:** no change to the back end, the IPC contract, dependencies, `layers.json`, CI; tabs, keys, colors, exit message and restart as today.

## Safety net (C4)

Suite `terminal-panel`, before (T1) and after (T7), by `checks/run_suite.r7.sh`: the checks of `run_suite.sh` plus the tests of `scripts/e2e/terminal.py`, which `npm run verify` does not run, with the temporary folder taken from `TMPDIR`, because the old script cannot make its folder in the Mac's sandbox. The old script stays as it is.

## Insertion (C3)

`new_milestone`: T1-T8 follow R8. No step is pending.

## Risk

HIGH by the task's triggers (terminal/PTY); this revision changes one front-end file and one check. Rollback: revert the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
