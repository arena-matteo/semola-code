// Multi-cursor editing (m1-editing-essentials, THINK decision 5; owner decision: VS Code's default
// keys). The editor accepts several selections; Alt+Click adds a cursor and Shift+Alt+drag selects
// a column. The commands below are the app's (keymap.json), so each OS gets VS Code's keys.
import { EditorSelection, EditorState, type Extension } from "@codemirror/state";
import { EditorView, crosshairCursor, rectangularSelection } from "@codemirror/view";
import { addCursorAbove, addCursorBelow } from "@codemirror/commands";
import { selectNextOccurrence } from "@codemirror/search";
import { EMPTY_FIND, MATCH_CAP, findMatches } from "./find";

/** Several selections, Alt+Click adds a cursor, Shift+Alt+drag selects a column. */
export function multiCursorExtensions(): Extension[] {
  return [
    EditorState.allowMultipleSelections.of(true),
    EditorView.clickAddsSelectionRange.of((event) => event.altKey && !event.shiftKey),
    rectangularSelection({ eventFilter: (event) => event.altKey && event.shiftKey }),
    crosshairCursor({ key: "Alt" }),
  ];
}

/** Adds a cursor on the line above (or below) every cursor. */
export function insertCursor(view: EditorView, below: boolean): boolean {
  return below ? addCursorBelow(view) : addCursorAbove(view);
}

/**
 * Ctrl/Cmd+D: with an empty cursor selects the word under it; then adds the next occurrence of
 * the selected text (whole word when it started from a word), wrapping at the end.
 */
export function addSelectionToNextFindMatch(view: EditorView): boolean {
  return selectNextOccurrence(view);
}

/**
 * Ctrl/Cmd+Shift+L: selects every occurrence of the main selection (case-sensitive), or of the
 * word under the cursor (whole word). The occurrence the cursor was on stays the main one.
 */
export function selectHighlights(view: EditorView): boolean {
  const { state } = view;
  let { from, to } = state.selection.main;
  let wholeWord = false;
  if (from === to) {
    const word = state.wordAt(from);
    if (!word) return false;
    ({ from, to } = word);
    wholeWord = true;
  }
  const search = state.sliceDoc(from, to);
  const { matches } = findMatches(
    state,
    { options: { ...EMPTY_FIND, search, caseSensitive: true, wholeWord }, scope: null },
    MATCH_CAP,
  );
  if (matches.length === 0) return false;
  const main = Math.max(
    0,
    matches.findIndex((m) => m.from === from),
  );
  view.dispatch({
    selection: EditorSelection.create(
      matches.map((m) => EditorSelection.range(m.from, m.to)),
      main,
    ),
    effects: EditorView.scrollIntoView(matches[main]!.from),
    userEvent: "select.search.matches",
  });
  return true;
}
