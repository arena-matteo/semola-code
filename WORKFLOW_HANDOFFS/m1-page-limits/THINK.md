# THINK: m1-page-limits, revision 1

## Evidence (2027-01-01, env/dev at fe75d56)

- **What is good already.** The page has no remote content. The policy allows scripts of the app only, no `eval`, and connections to the app only. Files, names and terminal output are shown as text: no `{@html}`, `innerHTML` or `DOMParser` in `src`. Tauri refuses the app's commands to a page that is not the app's (`tauri` 2.13.0, `webview/mod.rs`). Dependencies have exact versions and CI installs them without running their scripts.
- **Leaving the app.** No handler says where the window may navigate, and the content policy does not govern that. `form-action` is not covered by `default-src`, and is missing.
- **Permissions.** The capability holds `core:default`, which also grants menus, the tray, images and paths. The page uses events, the log and a few window functions (`src/lib/ipc/window.ts`, `watch.ts`, `questions.ts`).
- **HTML from text.** Svelte makes its templates through a Trusted Types policy of its own (`svelte-trusted-html`), so the browser can be told to refuse every other way. CodeMirror, xterm and the app do not use one. Not every webview knows this rule; one that does not ignores it.
- **Workspace files.** At start, a remembered workspace file that lists a folder the user did not open with it is refused (`find_project`, T33). While the app is open, a file that was chosen can be read again after it changed, with what it lists then.
- **Terminal.** Its text is typed in the page. Rust gets text, and cannot tell a key pressed by the user from text sent by other code of the page.

## Decisions

1. **The window stays on the app.** Rust allows navigation to the app's own address only (the development server in debug builds only), and refuses new windows and downloads, on the three systems. Refusals are logged without the address.
2. **Content policy:** add `form-action 'none'`, `frame-src 'none'`, `worker-src 'none'`, `require-trusted-types-for 'script'` and `trusted-types svelte-trusted-html`. `style-src 'unsafe-inline'` stays: CodeMirror, xterm and the palettes write styles while running.
3. **Permissions:** `core:default` is replaced by the list of those in use. A test holds the exact list, so adding one is a visible choice.
4. **Workspace files:** when the user chooses a file, Rust reads at once which folders it lists and remembers them with the choice. Reading it again opens only those, plus the ones the user added since with the folder dialog. If it lists another, nothing changes and the message says to open the file again with Open Workspace: the rule of the start, now also while the app is open. No new question and no change of the IPC contract.
5. **Rules for the code:** ESLint refuses `{@html}`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, `eval` and `new Function` in `src`.
6. **A test on the real app:** in debug builds only, a variable makes Rust run in the page a fixed script that tries the closed doors and logs, for each, refused or not. `scripts/e2e/page_limits.py` reads the log; CI runs it on the three systems. The code is not compiled in release builds, as for `SEMOLA_E2E_TERMINAL_INPUT`.
7. **The terminal stays as it is, and the documents say so.** Code that managed to run in the page would have the rights of the user through the terminal, as in other editors with one. This task makes it hard to get in; it does not contain it once inside.
   - **The alternative:** the terminal in a page of its own, the only one that may write to it. In Tauri several webviews in a window are behind an `unstable` feature, and focus, keys, menus, themes and tabs would have to be made again. It is a task of its own, with a trial on each system first. Proposed for after the MVP; not in this plan.
8. `SECURITY.md` and `docs/ARCHITECTURE.md` get a short section: what the page may do, what is refused, what is left.
9. Independent review and SonarQube on a draft pull request, before the owner's check.

## Limits, known and accepted

- A hostile dependency inside the build runs as the app: exact versions, the lock file and installs without scripts lower the risk, they do not end it.
- Links of the terminal still open in the system browser.
- A workspace file is trusted for what it lists at the moment the user chooses it in the dialog or on the command line.
- Flaws of the webviews themselves.

## What the user sees

One difference: after adding a folder by hand in the text of the open workspace file, the app asks to open the file again. Adding it with Add Folder works as before.

## Owner's check (S5)

Editor, colors, themes, palettes, Settings, terminal and its links; the title bar (move, double click, buttons); a workspace: open, Add Folder, save, a folder written by hand in the file, and the message; the last project at the next start.

## Rollback

Revert of the squash commit. No data on the disk changes form.
