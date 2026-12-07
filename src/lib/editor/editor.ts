// CodeMirror 6 set-up for the editor area: extensions, indentation folding, translated
// phrases (reconfigured live when the UI language changes), the token theme, change batching for the activity log and the file shortcuts.
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  foldGutter,
  foldKeymap,
  foldService,
  indentUnit,
} from "@codemirror/language";
import { Compartment, EditorState, countColumn, type Extension } from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type ViewUpdate,
} from "@codemirror/view";
import { t } from "../i18n";

/** CodeMirror strings used by the enabled extensions, translated through `t("cm.<phrase>")`. */
export const CM_PHRASES = [
  "Fold line",
  "Unfold line",
  "Folded lines",
  "Unfolded lines",
  "folded code",
  "unfold",
  "to",
  "close",
  "Control character",
  "Selection deleted",
] as const;

export function phrases(): Record<string, string> {
  return Object.fromEntries(CM_PHRASES.map((p) => [p, t(`cm.${p}`)]));
}

/** Holds the language-dependent extensions: the phrases and the content's accessible label. */
export const localized = new Compartment();

function localizedExtensions(label: string): Extension {
  return [
    EditorState.phrases.of(phrases()),
    EditorView.contentAttributes.of({ "aria-label": label }),
  ];
}

/** Re-translates an open editor (phrases and label) in the current UI language; keeps its state. */
export function relocalize(view: EditorView, label: string): void {
  view.dispatch({ effects: localized.reconfigure(localizedExtensions(label)) });
}

/** Lines scanned below a line to find the end of its indented block. */
export const FOLD_SCAN_LINES = 10_000;

/** Width of the leading whitespace, or null for a blank line. */
function indentWidth(text: string, tabSize: number): number | null {
  const lead = /^[ \t]*/.exec(text)![0];
  if (lead.length === text.length) return null;
  return countColumn(lead, tabSize);
}

/**
 * Indentation folding while no language is loaded: a line followed by more-indented lines
 * folds them (blank lines inside the block included, trailing ones not).
 */
export const indentationFolding = foldService.of((state, lineStart) => {
  const doc = state.doc;
  const line = doc.lineAt(lineStart);
  const base = indentWidth(line.text, state.tabSize);
  if (base === null) return null;
  let end = -1;
  const last = Math.min(doc.lines, line.number + FOLD_SCAN_LINES);
  for (let n = line.number + 1; n <= last; n++) {
    const next = doc.line(n);
    const width = indentWidth(next.text, state.tabSize);
    if (width === null) continue;
    if (width <= base) break;
    end = next.to;
  }
  return end > line.to ? { from: line.to, to: end } : null;
});

/** Editor colors from the style tokens (src/app/style/tokens.ts), for both palettes. */
export const tokenTheme = EditorView.theme({
  "&": {
    height: "100%",
    backgroundColor: "var(--wb-editor-bg)",
    color: "var(--wb-editor-text)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: '"SF Mono", Menlo, Consolas, "DejaVu Sans Mono", ui-monospace, monospace',
    fontSize: "13px",
    lineHeight: "1.5",
  },
  ".cm-content": { caretColor: "var(--wb-cursor)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--wb-cursor)", borderLeftWidth: "2px" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
    { backgroundColor: "var(--wb-selection-bg)" },
  ".cm-gutters": {
    backgroundColor: "var(--wb-gutter-bg)",
    color: "var(--wb-gutter-text)",
    border: "none",
    borderRight: "1px solid var(--wb-border)",
  },
  ".cm-activeLine": { backgroundColor: "var(--wb-active-line-bg)" },
  ".cm-activeLineGutter": {
    backgroundColor: "var(--wb-active-line-bg)",
    color: "var(--wb-editor-text)",
  },
  "&.cm-focused .cm-matchingBracket": {
    backgroundColor: "var(--wb-match-bracket-bg)",
    outline: "1px solid var(--wb-border)",
  },
  ".cm-foldPlaceholder": {
    backgroundColor: "var(--wb-fold-placeholder-bg)",
    color: "var(--wb-editor-text)",
    border: "none",
    borderRadius: "4px",
    padding: "0 6px",
  },
  ".cm-foldGutter span": { color: "var(--wb-gutter-text)", padding: "0 4px" },
});

export interface Cursor {
  line: number;
  col: number;
}

export interface EditorCallbacks {
  /** The document text changed. */
  onDocChanged?: (update: ViewUpdate) => void;
  /** The main cursor moved (1-based line and column). */
  onCursor?: (cursor: Cursor) => void;
}

/** 1-based line and column of the main cursor; tabs count as `tabSize` columns. */
export function cursorOf(state: EditorState): Cursor {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  return {
    line: line.number,
    col: countColumn(line.text.slice(0, head - line.from), state.tabSize) + 1,
  };
}

export function editorExtensions(callbacks: EditorCallbacks = {}, label = ""): Extension[] {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightActiveLine(),
    drawSelection(),
    history(),
    foldGutter(),
    indentationFolding,
    bracketMatching(),
    indentUnit.of("    "),
    EditorState.tabSize.of(4),
    localized.of(localizedExtensions(label)),
    // Tab indents; Esc then Tab moves focus out (CodeMirror's accessible tab handling).
    keymap.of([...defaultKeymap, ...historyKeymap, ...foldKeymap, indentWithTab]),
    tokenTheme,
    EditorView.updateListener.of((update) => {
      if (update.docChanged) callbacks.onDocChanged?.(update);
      if (update.docChanged || update.selectionSet) callbacks.onCursor?.(cursorOf(update.state));
    }),
  ];
}

export function createEditorState(
  text: string,
  callbacks: EditorCallbacks = {},
  label = "",
): EditorState {
  return EditorState.create({ doc: text, extensions: editorExtensions(callbacks, label) });
}

/** One change of a transaction: replaced range in the old text and the inserted text. */
export interface EditChange {
  from: number;
  to: number;
  insert: string;
}

/**
 * Collects editor changes and hands them over after `delay` ms without typing, or on `flush`
 * (before a save or a document switch). Used for `logContent("edit", …)`.
 */
export function createEditBatcher(
  emit: (changes: EditChange[]) => void,
  delay = 1000,
): { add(update: ViewUpdate): void; flush(): void } {
  let pending: EditChange[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (pending.length === 0) return;
    const batch = pending;
    pending = [];
    emit(batch);
  };
  return {
    add(update) {
      update.changes.iterChanges((fromA, toA, _fromB, _toB, inserted) => {
        pending.push({ from: fromA, to: toA, insert: inserted.toString() });
      });
      clearTimeout(timer);
      timer = setTimeout(flush, delay);
    },
    flush,
  };
}

export type FileShortcut = "open" | "save" | "saveAs";

interface KeyInfo {
  key: string;
  code?: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  repeat?: boolean;
  defaultPrevented?: boolean;
}

/** Ctrl+O / Ctrl+S / Ctrl+Shift+S (Cmd on macOS). Physical key code as a fallback. */
export function matchFileShortcut(event: KeyInfo, mac: boolean): FileShortcut | null {
  if (event.defaultPrevented || event.repeat || event.altKey) return null;
  const primary = mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!primary) return null;
  const key = event.key.length === 1 ? event.key.toLowerCase() : "";
  const is = (letter: string) => key === letter || event.code === `Key${letter.toUpperCase()}`;
  if (is("o") && !event.shiftKey) return "open";
  if (is("s")) return event.shiftKey ? "saveAs" : "save";
  return null;
}
