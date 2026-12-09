# m1-status-bar: THINK (decision record)

## Evidence (collected 2026-12-09, `main` 719119c)

| Item | Value | Source |
| --- | --- | --- |
| Status bar | Fixed markup. Left: portability, Full log, messages. Right: cursor `Ln, Col`, encoding and EOL as plain text (T16), settings warning, EN / IT switch, side bar and panel toggles. No way for other code to add items. | `src/app/StatusBar.svelte` |
| Cursor | `Cursor {line, col}` from the main selection; no selection count | `src/lib/editor/editor.ts` `cursorOf` |
| Indentation | Fixed: `indentUnit` four spaces, `tabSize` 4, for every file | `src/lib/editor/editor.ts` `editorExtensions` |
| Commands | Change File Encoding and Change End of Line Sequence exist (T16) and open quick picks; Go to Line does not exist; Ctrl/Cmd+G is free in `keymap.json` | `src/lib/commands/catalog.ts`, `keymap.json` |
| Feature | ED-17: language, encoding, EOL, indentation, Ln/Col, selection count, each clickable. ED-18 (Go to line, Ctrl+G) is planned for M2. | `docs/FEATURES.md` |
| Language | No language detection yet (`m1-language-picker`, SX-03) | `docs/ROADMAP.md` |

## Decisions

1. **Item API** (`src/lib/statusbar/items.ts`): a small registry, as in VS Code's `createStatusBarItem`.
   - `register({id, side: "left" | "right", order, text, tooltip?, command?, ariaLabel?})` returns a handle with `update(partial)` and `dispose()`.
   - The store lists the visible items per side, sorted by `order`.
   - An item with `command` is a button that runs it through the command registry, with source `"statusBar"`, logged as `command.run`. An item without `command` is plain text.
   - The editor items below use the API. Items that already exist (portability, Full log, messages, settings warning, language switch, toggles) stay as they are; they can move to the API later.
2. **Editor items** (right side, in VS Code's order), shown while a document tab is active:
   - **Ln/Col**: `Ln 12, Col 5`; with a selection, ` (34 selected)`, counting characters in every selection. Click: Go to Line/Column.
   - **Indentation**: `Spaces: 4` or `Tab Size: 4`. Click: the indentation picker.
   - **Encoding**: the T16 text. Click: Change File Encoding.
   - **EOL**: LF, CRLF or CR. Click: Change End of Line Sequence.
   - **Language**: `Plain Text`, not clickable (owner decision). `m1-language-picker` will give it a command.
3. **Indentation** (owner decision: picker plus detection):
   - On open the indentation is detected from the file's leading whitespace:
     - more lines starting with a tab than with spaces means tabs;
     - otherwise spaces, with the size that best explains the differences between consecutive indented lines (2, 4 or 8, among 1–8);
     - no indented line keeps the default of 4 spaces.
   - The setting is per document, applied to the editor through a CodeMirror compartment: `indentUnit` and `tabSize`.
   - It changes no text and does not mark the document modified.
   - Commands:
     - `editor.action.indentUsingSpaces` and `editor.action.indentUsingTabs` ask for the size, 1–8, in the quick pick;
     - `editor.action.detectIndentation` detects again from the current text;
     - `workbench.action.editor.changeIndentation`, the item's click, offers these three actions in a quick pick.
   - Converting existing indentation is out of scope.
4. **Go to Line/Column** (owner decision): `workbench.action.gotoLine`, Ctrl+G or Cmd+G.
   - It opens the InputBox (T14) with the current line and the number of lines as its prompt.
   - `42` or `42:7`, also `42,7`, moves the cursor there, clamped to the document, centres the line and focuses the editor.
   - Invalid input keeps the box open with a message; Esc cancels.
5. **Categories and texts**:
   - indentation commands go under a new category **Editor**, Go to Line under **Go**;
   - every title, tooltip and item text is in EN and IT;
   - the keymap test keeps Ctrl/Cmd+G unique and clear of CodeMirror's keys.
6. **Verification**:
   - Vitest:
     - API: register, update, dispose, order, click runs the command;
     - indentation detection table;
     - selection count;
     - Go to Line parsing and clamping;
     - status bar items, with each click opening its picker or command.
   - Real-app check by the owner: click EOL on a CRLF file, choose LF and save; click the indentation item and Ln/Col; the language item is not clickable.
   - The agent checks with `xxd` that the saved file has LF only.

## Deviations

- Roadmap "e2e" evidence is the owner's real-app check plus a byte check by the agent (no E2E suite), as in T16.
- Go to Line (ED-18, planned for M2) moves forward to M1, for its Ctrl/Cmd+G part only, because the owner chose it as the Ln/Col click. Quick Open (Ctrl+P) stays in M2.
- Existing status-bar items are not moved onto the new API in this task.

## Risk

Approval-gate level **HIGH**. Trigger: **more than 10 files**.

No new dependency, no file-system writes beyond saving as today, no change to IPC or Rust.

**Rollback:** `git revert` of the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
