# THINK: m1-remember-session, revision 1

## Evidence (2026-12-31, env/dev at 49c97d0)

- **Window:** `create_main_window` (`src-tauri/src/lib.rs`) builds it from `tauri.conf.json`: always 1280 x 800, at least 640 x 400. It is created before the page is loaded, and nothing reads its size later. T33 left size and place to T45.
- **Terminals:** `src/lib/terminal/terminals.ts` holds the tabs in memory: number, name, folder. They belong to the app, not to the project: opening another project leaves them running. `TerminalsView.svelte` mounts every terminal of the list, and a mounted one starts its shell.
- On macOS several terminals opened at the same moment may fail (known defect, with its own place in the order before T35).
- **Epoch converter:** `src/lib/epoch/state.svelte.ts` keeps zone, unit, the two texts and the pause in memory: "Nothing is saved" (T31, THINK 6). The owner now asks for the opposite.
- **Files of T33:** `data/state/<hash>.json` is for one project and holds no path; `data/recent.json` is written by Rust alone and refused to every command by `Scope::is_protected`.
- **Explorer:** Refresh and Collapse All are the characters U+27F3 and U+229F, drawn by the font of the system; New File and New Folder are drawings (SVG, 16 x 16, `currentColor`). The empty explorer has three buttons without their keys; the welcome tab writes the key in the text of the button.

## Decisions: the window

1. **`data/window.json`**, one for the app and not one per project: size, place, maximized or not. Rust alone writes and reads it; the front end has no part in it, and `Scope` protects it as `recent.json`.
2. **Applied when the window is created**, so it does not jump after it is shown. The file is small and in the data directory, where the settings already are.
3. **The size kept is the one of the normal window.** Maximized is remembered apart, so that restoring it down gives the size of before. Minimized and full screen are not remembered.
4. **A window that nobody could reach is never made:** the size stays between the minimum and the screen; the place is used only if enough of the title bar is on a screen that is connected now, else the system chooses. A screen unplugged is the ordinary case.
5. **Under Wayland** an app can neither read nor choose its place: there the size and maximized are remembered, the place is not.
6. **Written** half a second after the last change and when the window closes, atomically, never on the thread of the window. Missing, damaged or foreign file: the window of today.
7. **No new dependency:** `tauri-plugin-window-state` does something similar, but it brings commands for the page and its own file; the part needed here is small.

## Decisions: terminals and epoch converter

8. **`data/session.json`**, one for the app, with a section for each subject (`terminals`, `epoch`), because neither belongs to a project. Two commands, `read_session` and `write_session`: sections known by name, objects only, 64 KB at most, other sections kept, atomic, the rules of the state of T33.
9. **Terminals:** the tabs come back in their order, with number, name, folder and the active one. Each is a **new shell**: the text on the screen, the history shown and the programs running are lost. At most 20 tabs.
10. **A shell starts only when its tab is shown** for the first time. So the start is not slower, a hidden panel starts nothing, as today, and the terminals do not open all together (the defect of macOS).
11. **The folder is used only if it is one of the project open now**; else the terminal keeps its name and starts in the folder of the active file or the first one, as a new terminal does. One that was in the home folder starts there again.
12. **Only at start.** Opening another project while the app runs changes no terminal, as today. Closing a tab forgets it; with every tab closed the next start opens one ordinary terminal.
13. **Epoch converter:** the two texts, the unit and the zone come back. The zone is kept only if the user chose another than the one of the system, so that a computer that travels follows its own. The pause is not remembered: the clock starts again. Empty fields leave nothing in the file. At most 200 characters each.
14. **Restored before use:** what the user types or opens while the file is read wins.
15. **Privacy:** `session.json` holds the names and folders of the terminals and the values of the converter, in clear, in the data directory of the user. The log gets outcomes and counts only: no name, value or path.

## Decisions: explorer

16. **Icons:** Refresh is a round arrow, Collapse All two lines that close towards each other, drawn as the other two (SVG, same stroke, `currentColor`), so they follow every theme. Titles, commands and places stay. The owner judges them in the check; another drawing can be asked there.
17. **Empty explorer:** the three buttons stay in their order, each with its key beside it when it has one; New File, Open File and the Command Palette are added. The keys come from the table of the commands, so they are those of the system in use. Nothing changes when a folder is open.

## Decisions: work

18. Texts in IT and EN; bindings, contract tests and reference catalogs updated. Existing tests stay, except the catalogs, the counts of the commands and those of the text of the empty explorer.
19. Independent review and SonarQube on a draft pull request before the owner's check. `check_reviewed_files.py` runs before the review is closed (lesson of T33: the first list leaves files out).
20. Roadmap: T73 added before T34, T45 without the size and place of the window. The MVP then has 31 tasks, 28 done.

## Limits, known and accepted

- What was changed in the last instant before a crash or a forced closing may be lost.
- Two copies of the app open together: the last one that writes wins, as for `recent.json`.
- A screen with another scale may change the size by a few pixels.

## Owner's check (S5)

In the debug build, closing and opening the app each time: the window resized and moved; maximized, then restored down; terminals with a name, in two folders, one closed, with the panel hidden; the text of the terminals not coming back; epoch and date written, unit and zone chosen, then cleared; the two icons in a light and in a dark theme; the empty explorer with keys and every button; Italian texts.

## Rollback

Revert of the squash commit; `data/window.json` and `data/session.json` are then ignored.
