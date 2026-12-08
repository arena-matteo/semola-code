# m1-tabs-documents: THINK (decision record)

## Evidence (collected 2026-12-08, `main` d232669)

| Item | Value | Source |
| --- | --- | --- |
| Documents | `createDocumentsStore()` holds **one** `current` document (`id`, `path`, `name`, `encoding`, `bom`, `eol`, `size`, `text`, `dirty`); Open and Open settings.json ask to discard unsaved changes, then replace it | `src/lib/editor/documents.ts` |
| Editor | `CodeEditor.svelte` owns one `EditorView` and builds a **new** `EditorState` when the document id changes, so undo history, selection and scroll are lost on a switch | `src/app/CodeEditor.svelte` |
| Tab strip | `EditorArea.svelte`: one document (or Welcome) tab and the Settings tab, ARIA tabs with Left/Right | `src/app/EditorArea.svelte` |
| Close guard | Rust `Guard {dirty, prompt}`; `confirm_discard` (two buttons) and the window-close question | `src-tauri/src/dialog.rs` |
| Dialog plugin | `tauri-plugin-dialog` 2.9.0 has `MessageDialogButtons::YesNoCancelCustom(yes, no, cancel)` and `MessageDialogResult::Custom(label)`: a three-button native question needs no new dependency | crate source |
| CodeMirror | `@codemirror/view` 6.44.2: `view.setState(state)` swaps documents, `view.scrollSnapshot()` returns an effect that restores the scroll position | `node_modules/@codemirror/view` |
| Commands | registry and keymap (T13); keymap tests reject duplicate keys and clashes with CodeMirror's keys | `src/lib/commands` |
| Explorer | not built yet (T20); no caller opens a preview tab today | `docs/ROADMAP.md` |

## Decisions

1. **Rust close question** (owner decision): `confirm_save(prompt)` replaces `confirm_discard`; a native question with three custom buttons (Save, Don't Save, Cancel) returning `"save" | "discard" | "cancel"` (closing the dialog = cancel). The window-close question stays two buttons (Discard / Cancel), with a message that names the file or the number of files with unsaved changes; saving from the window-close question is out of scope.
2. **Document manager** (`src/lib/editor/documents.ts`): a list of tabs in order and the active tab. A tab is a document or the Settings tab. Each document keeps its own saved text and latest text, so `dirty` is per document; Rust is told whether **any** document is dirty.
   - `open()` / `openPath(path, {create, preview})`: a path already open is activated instead of read again; `preview: true` replaces the current preview tab (if any) instead of adding one; a preview is pinned by an edit, a save or `pin(id)`. Open (Ctrl+O) and Open settings.json open pinned tabs.
   - `activate(id)`, `next()` / `previous()` (wrapping), `move(id, index)`, `moveBy(id, ±1)`.
   - `close(id)`: a dirty document asks the three-button question; Save writes it (failure keeps the tab open), Don't Save closes it, Cancel keeps it. `closeOthers(id)` and `closeAll()` ask for each dirty document in tab order and stop at the first Cancel. Closing the active tab activates its right neighbour, else its left one.
   - Logged: `tab.close {choice}` when the question was asked (`save`, `discard`, `cancel`); commands are already logged as `command.run`.
3. **One `EditorState` per document** (roadmap constraint): `CodeEditor` keeps a map from document id to `EditorState` and the last scroll snapshot; a switch stores the outgoing state and snapshot and restores the incoming ones with `setState` and the snapshot effect, so selection, scroll and undo history survive; closing a document drops its state. Edits batched for the log are flushed before a switch.
4. **Tab strip** (`src/app/TabStrip.svelte`, used by `EditorArea`): name, dirty marker (●, accessible label), close button (× on hover, focus and the active tab; the dirty marker turns into × on hover as in VS Code), middle-click closes, preview tab in italics, double click pins, horizontal scroll when the tabs do not fit with the active one scrolled into view; the full path in the tooltip. A context menu (right click or Shift+F10 / the Menu key): Close, Close Others, Close All, Move Left, Move Right, Keep Open (for a preview). ARIA tabs pattern: Left/Right/Home/End move the focus, Enter or Space activates, Delete closes. The Welcome tab shows when no tab is open.
5. **Reorder with the mouse** (owner decision): pointer events (`pointerdown`, `pointermove` past a 4 px threshold, `pointerup`) with pointer capture and a drop indicator; Esc cancels; no HTML drag-and-drop (it clashes with Tauri's file-drop handling).
6. **Commands and keys** (rule from T13; owner decision on keys): `workbench.action.closeActiveEditor` (Ctrl+W / Cmd+W), `workbench.action.closeOtherEditors`, `workbench.action.closeAllEditors` (no keys), `workbench.action.nextEditor` (Ctrl+PageDown, Ctrl+Tab / Cmd+Alt+Right, Ctrl+Tab), `workbench.action.previousEditor` (Ctrl+PageUp, Ctrl+Shift+Tab / Cmd+Alt+Left, Ctrl+Shift+Tab), `workbench.action.moveEditorRight` (Ctrl+Shift+PageDown / Cmd+Shift+PageDown), `workbench.action.moveEditorLeft` (Ctrl+Shift+PageUp / Cmd+Shift+PageUp), `workbench.action.keepEditor` (no keys); category "View", EN/IT. Ctrl+Tab goes through the tabs in order, not by recent use. The keymap tests keep the keys free of duplicates and of CodeMirror clashes; if one clashes, the step reports it and picks the VS Code alternative.
7. **Settings tab**: becomes a tab of the strip like the others (reorder, close, menu); never dirty.
8. **Verification**: Rust tests for the three-button answer mapping; Vitest for the document manager (open, focus existing, preview replace and pin, close with each answer, close others/all with a Cancel in the middle, move, next/previous, dirty per document and the Rust flag), the editor state map (undo, selection and scroll snapshot kept across switches) and the tab strip (marker, close, middle click, double click, menu, keys, pointer drag); real-app check (roadmap e2e): the owner opens 3 files, edits one, switches tabs (undo and cursor kept), closes the edited one and sees Save / Don't Save / Cancel.

## Deviations

- Roadmap evidence "e2e: open 3 files, edit one, close prompts" is a real-app check by the owner with a screenshot, as there is no E2E suite (owner decision in T12/T13).
- The preview tab is in the model and the strip but has no caller until the explorer (T20) (owner decision).
- The window-close question keeps two buttons (Discard / Cancel); a Save choice there needs a round trip to the front end and is left out.

## Risk

Approval-gate level **HIGH**, trigger:
- **more than 10 files** (Rust dialog, document manager, editor, tab strip, workbench, commands, keymap, catalogs, tests, docs).

No new dependency, no new permission; saving from the close question uses the existing `write_file` path and scope.

**Rollback:** `git revert` of the squash commit; no data format changes.

Contingencies: K1..K12 apply as written in change-assurance
