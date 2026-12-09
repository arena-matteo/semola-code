# m1-editing-essentials: THINK (decision record)

## Evidence (collected 2026-12-09, `main` f49f7a6)

| Item | Value | Source |
| --- | --- | --- |
| Editor | One selection only (no `allowMultipleSelections`). Keymap: `defaultKeymap`, `historyKeymap`, `foldKeymap`, `indentWithTab`. No search. | `src/lib/editor/editor.ts` |
| CodeMirror keys | `defaultKeymap` binds Alt-ArrowUp/Down (move line), Shift-Alt-ArrowUp/Down (copy line) and Mod-Alt-ArrowUp/Down (`addCursorAbove`/`addCursorBelow`). | `@codemirror/commands` 6.11.2 |
| CodeMirror API | `@codemirror/view` 6.44.2 has `clickAddsSelectionRange`, `rectangularSelection` (with an event filter) and `crosshairCursor`. | `@codemirror/view` |
| `@codemirror/search` | 6.7.3, MIT, by the CodeMirror author. Depends on `crelt` (already installed, MIT) and on `view`/`state` (installed). Provides `SearchQuery` (case, whole word, regexp, literal, replace with `$1`, `$&`), `selectNextOccurrence` and `selectSelectionMatches`. No preserve case, no find-in-selection scope. | npm registry, KB [S64] |
| App keymap | `keymap.json` has `key` (Windows and Linux) and `mac`; a test keeps every key unique and clear of the editor's keys. Ctrl/Cmd+F, H, D, Shift+L are free; F3 is free. | `src/lib/commands/keymap.json`, `keymap.test.ts` |
| Feature | ED-03 multi-cursor and column selection; ED-04 find/replace with case, whole word, regex, preserve case and Replace All. | `docs/FEATURES.md` |

## Decisions

1. **Dependency**: `@codemirror/search` =6.7.3, pinned in `package.json` and `package-lock.json`, and listed in `docs/DEPENDENCIES.md`. Only its query engine and its occurrence commands are used; CodeMirror's own search panel and `searchKeymap` are not.

2. **Find model** (`src/lib/editor/find.ts`, pure and tested):
   - a query: text, case sensitive, whole word, regex, preserve case, in selection;
   - all matches, up to 10 000 counted (then "10000+"), and the current one ("3 of 12");
   - invalid regex: a translated message with the browser's reason, and no matches;
   - find in selection: matches only inside the ranges selected when the option was turned on, kept as the document changes;
   - next and previous wrap around;
   - replace one and replace all as one undo step. Replace All on 10 000+ matches still replaces every match.
   - Regex replacements support `$1`…`$9`, `$&` and `$$`.
   - Preserve case adapts the replacement to the matched text: all upper → upper; all lower → lower; first letter upper and the rest lower → capitalised. Otherwise the replacement is used as typed. Hyphen and underscore parts are adapted one by one when the match and the replacement have the same number of parts.
   - A preserve-case table test covers these cases (roadmap evidence).

3. **Highlights**: a CodeMirror state field with mark decorations for every match while the box is open, the current one stronger; the editor scrolls to the current match. Colours come from theme variables, in light and dark.

4. **Find box** (`src/app/FindWidget.svelte`, owner decision: VS Code style), floating at the top right of the editor panel:
   - **Find row**: the Find field; Match Case (Aa), Match Whole Word, Use Regular Expression (.*); the count; Previous, Next, Find in Selection, Close.
   - **Replace row**, shown by a chevron or Ctrl/Cmd+H: the Replace field; Preserve Case (AB); Replace, Replace All.
   - **Keys**:
     - Enter / Shift+Enter: next / previous;
     - Esc closes and gives the focus back to the editor;
     - in Replace, Enter replaces and Ctrl/Cmd+Alt+Enter replaces all;
     - Alt+C / W / R / P / L toggle case, word, regex, preserve case and in selection (Cmd+Alt on macOS, as VS Code).
   - Opening with a single-line selection puts it in Find (owner choice). A selection over several lines turns on Find in Selection instead.
   - Read-only (binary) documents can be searched but not replaced.
   - Every text and tooltip is EN/IT, and the controls are accessible: buttons with `aria-pressed` and labels, a live region for the count.

5. **Multi-cursor** (owner decision: VS Code defaults):
   - the editor gets `allowMultipleSelections`, Alt+Click to add a cursor (`clickAddsSelectionRange`), and Shift+Alt+drag for column selection (`rectangularSelection` with that filter and `crosshairCursor`);
   - commands, category Selection (EN/IT), in the app keymap:
     - `editor.action.insertCursorAbove` and `editor.action.insertCursorBelow`: Ctrl+Alt+Up/Down on Windows, Shift+Alt+Up/Down on Linux, Cmd+Alt+Up/Down on macOS;
     - `editor.action.addSelectionToNextFindMatch`: Ctrl/Cmd+D;
     - `editor.action.selectHighlights`: Ctrl/Cmd+Shift+L.
   - `keymap.json` gains an optional `linux` field, as in VS Code, used on Linux in place of `key`.
   - The editor keymap drops CodeMirror's own bindings that would run twice: Mod-Alt-ArrowUp/Down. On Linux Shift-Alt-ArrowUp/Down becomes add-cursor, so copy line moves to Ctrl+Shift+Alt+Up/Down, as VS Code on Linux; elsewhere copy line keeps Shift-Alt-ArrowUp/Down.
   - The keymap test checks the Linux keys too.

6. **Find commands**, category Find (EN/IT), in the app keymap:

   | Command | Keys |
   | --- | --- |
   | `actions.find` | Ctrl/Cmd+F |
   | `editor.action.startFindReplaceAction` | Ctrl+H; Cmd+Alt+F on macOS |
   | `editor.action.nextMatchFindAction` | F3; Cmd+G on macOS |
   | `editor.action.previousMatchFindAction` | Shift+F3; Cmd+Shift+G on macOS |
   | `editor.action.replaceAll` | — |
   | `closeFindWidget` | — |

   - Cmd+G is Go to Line on macOS since T17, so on macOS Go to Line moves to Ctrl+G (VS Code's macOS key). Cmd+G becomes Find Next. This changes a T17 key on macOS only.
   - A search is logged as `find.search` with the pattern length (not the text), the options and the count. A replace is logged as `find.replace` with the count. The text typed in the fields goes through the content API like other typed text.

7. **Verification**:
   - Vitest:
     - preserve-case table;
     - find model: count, wrap, regex groups and errors, whole word, in selection, Replace All as one undo step;
     - find box: keys, toggles, focus, ARIA, EN/IT;
     - multi-cursor commands and keymap per OS.
   - Real-app check by the owner: a regex Replace All with a group and preserve case on a fixture file, then save; Alt+Click and the cursor-above/below keys; Ctrl/Cmd+D and Ctrl/Cmd+Shift+L; a column selection.
   - The agent compares the saved fixture with the expected file (`diff`, `xxd`).

8. **Revision 2: Ctrl+Shift+Up/Down on Linux** (owner, after the S3 real-app check):
   - On Linux Ctrl+Shift+Up/Down is not bound in the app or in CodeMirror, so the webview extends the selection to the line. The owner wants it to add a cursor above/below.
   - VS Code on Linux binds `editor.action.insertCursorAbove/Below` to Shift+Alt+Up/Down and, as secondary keys, Ctrl+Shift+Up/Down. Both are kept; Windows and macOS do not change.
   - `keymap.json` gets a second entry per command, for Linux only: an empty `key` or `mac` means no key on that OS, and `bindingsFor` skips it. The shortcut shown stays the first one (Shift+Alt).
   - Vitest: the Linux bindings, no key on Windows and macOS, no conflict with the editor's keys. The owner rechecks it in the app before the docs step.

9. **Revision 3: decision 8 withdrawn** (owner, after the S4 recheck): Shift+Alt+Up/Down add cursors on Linux and Ctrl+Shift+Up/Down keep extending the selection by lines, which is the S3 behaviour. S4's code was reverted before any commit and its report is BLOCKED (`evidence/S4.withdrawn.txt`). Revision 3 drops S4 and AC5; the docs step keeps the id S5 and depends on S3.

## Deviations

- Roadmap "e2e" evidence is the owner's real-app check plus a file comparison by the agent (no E2E suite), as in T16 and T17.
- macOS: Go to Line moves from Cmd+G (T17) to Ctrl+G, so that Cmd+G is Find Next as in VS Code.
- Copy line on Linux moves to Ctrl+Shift+Alt+Up/Down (VS Code's Linux keys), because Shift+Alt+Up/Down add cursors there.
- The roadmap estimated LOW/MEDIUM risk, but the new dependency makes it HIGH.

## Risk

Approval-gate level **HIGH**, triggers:
- **new runtime dependency**: `@codemirror/search` 6.7.3;
- **more than 10 files**.

No Rust or IPC change, and no new file-system writes (files are saved as today).

**Rollback:** `git revert` of the squash commit.

Contingencies: K1..K12 apply as written in change-assurance
