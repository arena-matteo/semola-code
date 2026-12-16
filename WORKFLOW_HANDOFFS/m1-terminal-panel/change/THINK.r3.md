# m1-terminal-panel — change CR-001 (revision 3): terminal tabs, and a resize at once

Kind: change request, with a fix. Baseline: `plan.r2.approved.json` (revision 2) and its PASS reports S1–S5.

## Trigger

- **Fix.** During the owner's check of T72 (2026-12-16) the log showed bursts of `ResizeObserver loop completed with undelivered notifications`. The owner asked to look into it, then for a plan.
- **Request.** The owner asked to include "la possibilita` di aprire piu terminali (VSCode like style)" in the same plan, and decided (REQUEST.md): tabs like the editor's file tabs, inside the terminal section; no split; a terminal whose shell ended stays open as today; choose the folder, rename, move between terminals from the keyboard.

## Evidence (`main` = `env/dev` 60f6e78)

- **The resize.** When the side bar appears, the terminal shrinks by about 16 px per frame for a quarter of a second instead of at once; each frame logs an error and refits xterm. Cause: the containers `.terminal` of `src/app/Panel.svelte` and `src/lib/terminal/TerminalView.svelte` are flex items without `min-width: 0`, so they cannot be narrower than the text they hold. Reproduced twice in a copy with WebKitGTK, the app's engine on Linux: 16 errors and 18 changes of size before, 0 and 2 after. jsdom has no layout, so the automated tests cannot see it.
- **Several terminals.** The back end already runs any number (`Terminals`, ids `t1`, `t2`…, each with its log file; `kill_all` ends them all). `TerminalView` and `TerminalSession` each hold one terminal and share nothing. Only the workbench keeps a single view.
- `src/lib/terminal` is a feature: it cannot import the editor's `TabStrip` (layer rule). `lib/ui/ContextMenu` is shared.
- In the roadmap several terminals belong to T50 `m2-terminal-profiles` (TM-02, M2), with shell profiles and the Claude Code profile.

## Decisions

1. **Resize at once:** `min-width: 0` on the two containers.
2. **A tab per terminal** (owner), in the panel's header, right of Terminal | Output and shown with the Terminal tab, so the terminal loses no height: name, **×** on hover and on the active tab, and a **+** after the last one, as in the editor. Click selects, middle click and Delete close, Left/Right/Home/End move the focus, the tabs scroll sideways and the + stays in view. No dragging of tabs.
   - `terminals.ts` keeps the list (no DOM): key, number, given name, folder, whether the shell has ended, the active one. `TerminalTabs.svelte` shows it.
   - Every terminal keeps its own `TerminalView`, mounted and hidden when not active: its shell, text, scroll position and search stay. Nothing is restored after a restart of the app.
   - The name is "Terminal N" ("Terminale N"), N the lowest free number; its tooltip adds the folder. No limit on their number.
3. **Open and close.**
   - **New Terminal** (`workbench.action.terminal.new`, Ctrl+Shift+\` as in VS Code, also from inside the terminal; the +): a new tab, active, with the keyboard.
   - **Close Terminal** (the ×, middle click, Delete, the menu, a command): ends its shell and removes the tab; the right neighbor, else the left one, becomes active. No question, as in VS Code: the app cannot know whether a command is running. Closing the last one hides the panel; showing it again opens a new terminal.
4. **The end of a shell stays as today** (owner): the message, the tab stays (its name dimmed, "ended" for screen readers) and a key opens a new shell in the same folder. Kill the Active Terminal keeps doing this. The commands Clear, Find and Kill act on the active terminal.
5. **The folder** (owner): with two or more workspace folders, New Terminal asks in which one, the active file's folder first; Esc opens nothing. With one folder or none there is no question. The first terminal, opened with the panel, never asks, as today. Rust still accepts only a workspace folder.
6. **Rename** (owner): F2 on the focused tab, double click, the menu or the command Rename Terminal; Enter confirms, Esc or leaving the field keeps the old name, an empty name goes back to "Terminal N". At most 40 characters. Kept while the terminal is open; never logged.
7. **From the keyboard** (owner): the editor's keys for the next and previous tab (Ctrl+PageDown and Ctrl+PageUp, Ctrl+Tab and Ctrl+Shift+Tab, Cmd+Alt+Right and Left on macOS) move between terminals when the terminal has the keyboard, wrapping around, also with one terminal. These keys no longer reach the shell. Two commands, Focus Next Terminal and Focus Previous Terminal, do the same from the palette.
8. **Checks.** Vitest: the list (numbers, close, neighbors, rename, end), the tabs (mouse, keyboard, menu, rename), the keys, and the mounted workbench with several fake shells (input only to the active one, text kept, folder choice, the last one closed). The owner's check: open, switch and close several; a command that keeps running in a hidden one; `exit` and a key; rename; the folder choice; the keys; the side bar shown and hidden with no jump and no error in the log; light and dark theme.
9. **Docs and roadmap.** README, CHANGELOG, docs/ARCHITECTURE.md, docs/FEATURES.md (TM-02: terminal tabs delivered, profiles in M2), docs/ROADMAP.md (T50 keeps the profiles and the Claude Code profile).
   Log events: `terminal.new {source, count}`, `terminal.close {count}`, `terminal.rename`; no names or folders.

## Alternatives not chosen

- VS Code's list at the right of the terminal: the owner chose tabs.
- A second row for the tabs under the panel's header: about 30 px less for the terminal.
- The editor's `TabStrip` moved to `lib/ui`: it knows documents, previews and dragging; moving it would touch the editor.
- Two separate changes, the fix and the tabs: the owner asked for one; the fix is its own step and commit.

## Impact (C2)

- **affected_paths:** `src/lib/terminal`, `src/app/Panel.svelte`, `src/app/Workbench.svelte`, `src/app/contributions`, `src/app/terminal-workbench.test.ts`, `README.md`, `CHANGELOG.md`, `docs/ARCHITECTURE.md`, `docs/FEATURES.md`, `docs/ROADMAP.md`.
- **expected_collateral:** `WORKFLOW_HANDOFFS/m1-terminal-panel/evidence`, `WORKFLOW_HANDOFFS/m1-terminal-panel/REQUEST.md`.
- **Reopened:** S1–S4, re-verified by N7-VERIFY after the owner's check (N6).
- **Invariants:** the back end, the IPC contract, the dependencies and `layers.json`; the lazy start of the first terminal in the active root; a hidden terminal keeps running; the exit message and its key; the other keys of the shell.

## Safety net (C4)

Suite `terminal-panel` (`change/checks/run_suite.sh`): every test of `src/lib/terminal`, of the terminal in the workbench and of the workbench layout by name, and `npm run verify`, before (N1) and after (N8). No check is removed. The terminal's end-to-end checks run in CI on the three systems.

## Insertion (C3)

`new_milestone`: every revision 2 step is complete and merged; N1–N9 follow S5.

## Risk

HIGH, as for revision 2 (terminal/PTY): the app can now run several shells at a time, each started by the existing command, the program still chosen only by Rust. Closing a tab ends a running command without a question. Rollback: revert the squash commit; no data format changes.

Contingencies: K1..K12 apply as written in change-assurance
