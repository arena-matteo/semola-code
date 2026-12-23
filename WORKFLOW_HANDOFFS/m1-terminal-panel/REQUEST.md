# REQUEST: m1-terminal-panel

## Owner (2026-12-14)

> avvia T28

Next roadmap task (docs/ROADMAP.md, T28):

```text
Slug: m1-terminal-panel
Intent: xterm.js terminal in the bottom panel (fit, search, web-links, unicode11), connected to the PTY backend; copy/paste, theme colours, cwd = active root.
Task class: substantial
Context: KB §e decisions 2-3. Project rules: project-context.md. Audit trail: WORKFLOW_HANDOFFS/m1-terminal-panel/.
Constraints: WebGL addon off by default. Terminal created lazily on first open (startup budget). Plan ≤ 6 atomic steps, one Conventional Commit per step on branch feat/m1-terminal-panel, no-reply identity only, manual handoffs, human approval of the exact plan revision before any edit.
Expected evidence: e2e: open panel, run `echo semola`, see output on each CI OS.
Out of scope: Multiple terminals/profiles. Fixes to delivered work go through skills/change-assurance/SKILL.md, not this task.
Depends on: m1-terminal-backend, m1-themes
Narrowest verification: npm run test:e2e -- --spec terminal (PROPOSED; real command per project-context.md after M0)
HIGH-risk triggers: new dependencies (@xterm/*); terminal/PTY
```

## Owner's decisions (2026-12-14)

- When the shell ends: "Messaggio, poi un tasto riapre" — the text stays, a line says the process ended with its code and that a key opens it again; any key starts a new shell in the same folder.
- Keys: "Come VS Code" — Ctrl+Shift+C / Ctrl+Shift+V on Linux and Windows, Cmd+C / Cmd+V on macOS; Ctrl+C sends the interrupt to the shell; a few shortcuts stay with the app (command palette, toggle panel, toggle terminal, Quick Open), every other key goes to the shell.
- End-to-end test: "1 e 2 (per i CI)" — both: on Linux under Xvfb with real keys (xdotool), and on the three CI systems through a start option of debug builds only that opens the terminal and types the command.

## CR-001 (2026-12-16): terminal tabs, and the resize of the terminal

Asked whether to look into the `ResizeObserver loop` errors seen in the log: "si approfondisci grazie". Told of the cause and the two-line fix, and asked whether to plan it: "si procedi con il piano della CR, grazie". Then:

> si, va bene. Includici anche la possibilita` di aprire piu terminali (VSCode like style)

Owner's decisions on the terminals:

- Side by side (split)? "no, farei che si possono solo selezionare come schede dei file nell'editor ma nella sezione terminale per le shell".
- When a shell ends: "Resta aperto, come oggi".
- More actions at once: choose the folder, rename a terminal, move from one to the other from the keyboard.

After trying the tabs of N3 in the app (2026-12-16):

> sposta il toogle button di terminale e output in modo che sia verticale. "Terminale 1" e + sono ok. il resto tutto ok

Asked where and what the buttons show: "A sinistra", "Icone".

## Backlog: colors of the terminal's text (2026-12-16)

Asked while revision 4 of CR-001 was being written; to be planned after CR-001 is closed:

> riusciamo ad aggiungere una specie di prettier al testo scritto e mostrato dal terminale? Che prenda i colori della palette scelta e il tema

## CR-002 (2026-12-16): colors of the terminal's text

After the merge of CR-001 (PR #83). Asked what to color where programs give no color (A: the typed command and the output, B: the output, C: nothing) and whether it starts on (A) or off (B):

> 1A e 2A(disattivabile da config)

## CR-002, revision 6 (2026-12-16): the defects found by the review

The owner asked for an independent review before every merge ("va bene, integriamolo"). The one of PR #84 found eleven defects in the coloring and the merge was stopped. Asked whether to prepare a revision that fixes them before the merge: "si, procedi".

## CR-003 (2026-12-23): the silent terminal on Windows

The Windows check of the terminal failed twice in CI with no output from the shell. Told of it, and asked whether to handle it first, as its own task before T31, and to prepare its plan:

> si, procedi
