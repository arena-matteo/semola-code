# m1-terminal-panel — change CR-002 (revision 5): the terminal's text in the colors of the palette and the theme

Kind: change request. Baseline: `plan.r4.approved.json` (revision 4) and its PASS reports.

## Trigger

The owner (2026-12-16): "riusciamo ad aggiungere una specie di prettier al testo scritto e mostrato dal terminale? Che prenda i colori della palette scelta e il tema". Kept in the backlog while CR-001 was open (K11), planned after its merge (PR #83). The owner then chose: color the typed command and the output, on from the start, "disattivabile da config". The colors of programs that already use colors follow the palette in any case.

## Evidence (`env/dev` 5987604)

- **The sixteen colors** that programs ask for (green, red…) are two fixed sets in `src/lib/terminal/theme.ts`; only background, text, cursor and selection follow the theme.
- **The palette** reaches the page as a style sheet with `--wb-syntax-c-<category>` on `:root`, over the theme's `--wb-syntax-<token>`. The terminal watches only the root element's attributes, so it would not see a new palette.
- **By hue, not by role.** In several themes strings are red and types green: taking "green" from the strings would show the lines added in `git diff` in red. In the twelve bundled themes the syntax colors lie within 25° of red, blue or cyan almost everywhere, of yellow and green in most, of magenta in half.
- **Prototype** (a copy of the code, the real xterm, WebKitGTK):
  - xterm's decorations change the color of cells, not the text: the text copied is the same.
  - Writing 12 MB of output takes the same time with and without coloring (12.2–12.7 s against 12.3–12.4 s). Coloring the visible lines costs about 1.2 ms each time, 5 ms at most; the longest pause between two frames grew from 27 to 57 ms.
  - The start of the command is where the cursor is when the user starts typing: no need to guess the prompt.
  - To fix: a command that wraps onto a second line lost its color there; "warning" must be yellow in every theme; what happens in a full-screen program was not settled.

## Decisions

1. **The sixteen colors by hue.** For each of red, yellow, green, cyan, blue and magenta: the syntax color of the palette, else of the theme, nearest in hue and at most 25° away, with enough saturation; none, then today's color. The bright ones are the same color, moved towards the text color. Black, white and their bright ones stay neutral, as today. xterm's minimum contrast of 4.5 (VS Code's default) keeps every text readable on the panel.
2. **They follow at once** a change of theme, scheme or palette, in every open terminal. The shell of the app tells the terminal that the palette changed.
3. **What is colored, only where the program gave no color:**
   - *The typed command:* the command (also after `|`, `&&`, `;`) as a function call, options as attributes, strings, numbers, variables, operators, paths and links, comments.
   - *The output:* links, strings in quotes, paths with their line numbers, numbers with their units; the words for errors in red, warnings in yellow, success in green (the colors of decision 1).
   - It goes by the shape of the text, so now and then it colors a word that has nothing to do with it. Nothing is guessed about prompts.
4. **How:** `highlight.ts` says what to color in a line (no DOM, tested with a table of lines); `TerminalView` adds xterm decorations for the visible lines only, at most every 60 ms, and only for lines that changed. Wrapped lines are read as one. Full-screen programs (the alternate screen) are never colored, and coming back restores the colors. Lines longer than 2000 characters are not colored.
5. **The text never changes:** copy, find, the log and the shell get what they get today. No text is logged by this feature.
6. **The setting** `terminal.colorText` (true by default, section Editor, window scope), "Terminal: color the text", takes effect at once in every terminal. Off: no decorations; the sixteen colors of decision 1 stay.
7. **Checks.** Vitest: the sixteen colors on the twelve bundled themes (each keeps its hue, red is red) and with a palette; the table of lines, commands included; the view with a fake xterm: visible lines only, program colors respected, wrapped lines, the alternate screen, the setting. With WebKitGTK: look in light and dark, the same text copied, and the speed. Limit: at most 10% slower than without coloring and no pass over 16 ms, else the Executor stops and tells the owner. The owner's check: a command while typing, `ls`, `git diff`, a build with errors, `vim`, a change of palette and theme, the setting off and on, a long output.
8. **Docs:** README (Terminal, Settings), CHANGELOG, docs/ARCHITECTURE.md, docs/FEATURES.md (TM-01).

## Alternatives not chosen

- Adding color codes to the text before it is shown: it would change what programs count on, and the text copied with formatting.
- Coloring the whole scrollback: cost without use.
- Colors by role (green = strings): misleading, see the evidence.
- Shell integration (scripts in the user's shell) to know the prompt exactly: it changes the user's shell; not needed here.

## Impact (C2)

- **affected_paths:** `src/lib/terminal`, `src/App.svelte`, `src/app/Workbench.svelte`, `src/app/contributions`, `src/app/terminal-workbench.test.ts`, `README.md`, `CHANGELOG.md`, `docs/ARCHITECTURE.md`, `docs/FEATURES.md`.
- **expected_collateral:** `WORKFLOW_HANDOFFS/m1-terminal-panel/evidence`, `WORKFLOW_HANDOFFS/m1-terminal-panel/REQUEST.md`, and the settings' tests where a new setting changes a count (`src/app/settings-view.test.ts`, `src/app/settings-workbench.test.ts`, `src/lib/settings`).
- **Reopened:** S1–S4, N2, N3, P2, P3, P4 and P6, re-verified by Q6-VERIFY.
- **Invariants:** the text itself; the colors given by programs; full-screen programs; the back end, the IPC contract, the dependencies and `layers.json`; tabs, keys, folder, exit message and resize of CR-001.

## Safety net (C4)

Suite `terminal-panel`, unchanged command, before (Q1) and after (Q7). No check is removed.

## Insertion (C3)

`new_milestone`: every revision 4 step is complete and merged; Q1–Q8 follow P8.

## Risk

HIGH by the task's triggers (terminal/PTY); this change only touches how text is shown. The risks are speed and wrong colors, both covered by the setting. Rollback: revert the squash commit; a user can turn the setting off.

Contingencies: K1..K12 apply as written in change-assurance
