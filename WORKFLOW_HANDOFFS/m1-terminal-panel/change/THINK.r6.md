# m1-terminal-panel — change CR-002, revision 6: the defects found by the review

Kind: fix. Baseline: `plan.r5.approved.json` (revision 5) and its PASS reports Q1–Q5. THINK r5 stays valid, except how a command's start is remembered (its decisions 3 and 4).

## Trigger

The owner (2026-12-16) made an independent review a fixed step before every merge. The first one, on PR #84 (c3cfbb3), reported eleven defects in the coloring; the merge was stopped during Q6. Asked whether to prepare this revision, the owner answered "si, procedi".

## Evidence

Each defect was reproduced with a test on the real xterm in a copy of the code; all the tests failed on today's code.

1. xterm's automatic answers (device, cursor, focus) count as typing: the prompt is colored and the command is not.
2. Decorations whose marker died are never removed from xterm's sorted list (131 entries for 15 in use after 47 keys) and hide others: colors go missing.
3. A key pressed before the prompt, such as the one that restarts an ended shell, puts the command's start at column 0.
4. After Tab with several answers, or Clear, the command's start is lost.
5. The app's color stays over a color that the program gives later to the same text.
6. A line wrapped over the whole scrollback is read at every pass: up to 80 ms, the limit is 16.
7. `#` after a space in a quoted string turns the rest of the command into a comment.
8. The second rows of a wrapped line lose their colors when the shell erases and writes the same text again.
9. Text with only a background color from the program is recolored.
10. After `reset`, new output on an old command's row is colored as a command.
11. Paths with accented letters are colored in part.

**Prototype** of the decisions below, in the copy: the tests of the eleven defects and all the existing terminal tests pass; after 260 random steps (erase, insert, scroll, resize, clear, reset, typing) xterm's list always held exactly the decorations in use, in order, and the colors were those of a painter started at that moment, while today's code fails that test. Longest pass: 3.2 ms with normal lines, 1.4 ms with the huge one (today 46.6 and 79.6, same machine).

## Decisions

1. **A command is known by its prompt** (defects 3, 4, 10). With the start, the painter keeps the text that stood before it. The line is colored as a command only while it still begins with that text; else as output. When the shell draws the same prompt on another line before Enter, the command goes there. A key pressed on an empty line opens no command; what was typed ahead of the prompt is taken into account when the prompt comes. A reset forgets every command.
2. **xterm's own answers are not typing** (1): they are recognized by their form.
3. **xterm's list of decorations stays right** (2, 8): decorations are removed before their markers; when a marker in use has died, the next pass removes all the decorations and paints the lines in view again. Public API only.
4. **The program's colors are part of what makes a line different** (5), and a background counts as a color of the program (9).
5. **Huge lines are told by their rows, before reading them** (6).
6. **Strings and comments in one pass** (7); **paths with Unicode letters** (11).
7. **Tests.** One or more per defect, the random sequence with a fixed seed, and a limit on the rows read for a huge line (a count, not a time, so that a slow CI does not fail it). Each test of a defect is run on today's code first and must fail there. No existing test is changed.
8. **A second review.** After the fixes, `/code-review high 84` again. Confirmed defects of the coloring are fixed in that step, each with its test, inside `src/lib/terminal`; anything that needs another path or changes a decision stops the Executor, who tells the owner. The result is recorded in `evidence/R3.review.txt`.
9. **The owner's check, short:** typing after a restarted shell, Tab with several answers, Clear with a half-typed command, a long command on two lines, `git diff`, a path with accents, and a change of palette.
10. **Docs:** docs/ARCHITECTURE.md (how a command is recognized), README and CHANGELOG where they describe it.

**Known limits, accepted:** a program that asks for input at the start of an empty line, or an empty prompt, gets no command colors; if a prompt changes its own text after the typing began, that line falls back to the colors of output. In doubt, less color rather than a wrong one.

## Alternatives not chosen

- Merge now and fix later: the merge would put known defects in `env/dev`.
- Patch each case of a lost start by itself (Tab, Clear, restart, reset): more code, and the next case would be missed again.
- Shell integration: changes the user's shell (as in THINK r5).
- Reaching into xterm's private list: breaks with an update of xterm.

## Impact (C2)

- **affected_paths:** `src/lib/terminal`, `README.md`, `CHANGELOG.md`, `docs/ARCHITECTURE.md`.
- **expected_collateral:** `WORKFLOW_HANDOFFS/m1-terminal-panel/evidence`, `WORKFLOW_HANDOFFS/m1-terminal-panel/REQUEST.md`.
- **Removed:** the pending Q6–Q8, superseded by R6–R8. The owner's check of Q5 stays on record.
- **Reopened:** S1–S4, N2, N3, P2, P3, P4, P6, Q2, Q3 and Q4, re-verified by R6-VERIFY.
- **Invariants:** as in revision 5.

## Safety net (C4)

Suite `terminal-panel`, unchanged command, before (R1) and after (R7). No check is removed.

## Insertion (C3)

`new_milestone`: R1–R8 follow Q5.

## Risk

HIGH by the task's triggers (terminal/PTY); this revision only touches how text is shown. Rollback: revert the squash commit of PR #84; a user can turn `terminal.colorText` off.

Contingencies: K1..K12 apply as written in change-assurance
