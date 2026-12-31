// CodeMirror 6 set-up for the editor area: extensions, indentation folding, translated
// phrases (reconfigured live when the UI language changes), the token theme, change batching for the activity log and the file shortcuts.
import {
  copyLineDown,
  copyLineUp,
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  selectLine,
} from "@codemirror/commands";
import { multiCursorExtensions } from "./multicursor";
import type { KeyBinding } from "@codemirror/view";
import { bracketMatching, foldGutter, foldKeymap, foldService } from "@codemirror/language";
import {
  Compartment,
  EditorState,
  RangeSetBuilder,
  countColumn,
  type Extension,
  type Text,
} from "@codemirror/state";
import {
  EditorView,
  drawSelection,
  Decoration,
  ViewPlugin,
  type DecorationSet,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
  type ViewUpdate,
} from "@codemirror/view";
import { t } from "../i18n";
import { findExtensions } from "./find";
import { largeExtensions } from "./large";
import { syntaxColors } from "./syntax";
import { highlightExtensions } from "./highlight";
import { completionExtensions } from "./completion";
import {
  DEFAULT_INDENTATION,
  indentationCompartment,
  indentationExtensions,
  type Indentation,
} from "./indentation";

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
  "Completions",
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

const activeLineMark = Decoration.line({ class: "cm-activeLine" });

/**
 * Highlights the lines of the cursors that select nothing (m1-editing-essentials). CodeMirror's
 * highlightActiveLine also marks lines with a selection, and its opaque background hides the
 * selection drawn beneath the text; VS Code shows no line highlight under a selection either.
 */
export const activeLineHighlight = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = this.build(view);
    }
    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        this.decorations = this.build(update.view);
      }
    }
    build(view: EditorView): DecorationSet {
      const builder = new RangeSetBuilder<Decoration>();
      let last = -1;
      // Ranges are sorted, so line starts come in order.
      for (const range of view.state.selection.ranges) {
        if (!range.empty) continue;
        const line = view.lineBlockAt(range.head);
        if (line.from > last) {
          builder.add(line.from, line.from, activeLineMark);
          last = line.from;
        }
      }
      return builder.finish();
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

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
  /** Characters selected, over every selection range (0 without a selection). */
  selected: number;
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
    selected: selectedCount(state),
  };
}

/** Above this many code units a selection is counted in code units, not characters. */
export const EXACT_COUNT_LIMIT = 1_000_000;

/** Characters (code points) in every selection range; line breaks count as one. */
export function selectedCount(state: EditorState): number {
  let total = 0;
  for (const range of state.selection.ranges) {
    if (range.empty) continue;
    const size = range.to - range.from;
    total += size > EXACT_COUNT_LIMIT ? size : [...state.sliceDoc(range.from, range.to)].length;
  }
  return total;
}

/** CodeMirror bindings the app keymap runs itself (add cursor above/below, THINK decision 5). */
const DROPPED = new Set(["Mod-Alt-ArrowUp", "Mod-Alt-ArrowDown"]);

/**
 * CodeMirror's default keys, adjusted to the app's keymap (m1-editing-essentials):
 * - Alt+L belongs to Find in Selection (VS Code), so Select Line moves to Ctrl/Cmd+L as in
 *   VS Code;
 * - add cursor above/below are app commands, so CodeMirror's Mod-Alt-Arrow keys go;
 * - on Linux Shift+Alt+Up/Down add cursors, so copy line moves to Ctrl+Shift+Alt+Up/Down
 *   (VS Code's Linux keys); elsewhere it keeps Shift+Alt+Up/Down.
 */
export const EDITOR_DEFAULT_KEYMAP: readonly KeyBinding[] = defaultKeymap
  .filter((binding) => !DROPPED.has(binding.key ?? ""))
  .map((binding): KeyBinding => {
    if (binding.key === "Alt-l") return { key: "Mod-l", run: selectLine, preventDefault: true };
    if (binding.run === copyLineUp || binding.run === copyLineDown) {
      const arrow = binding.run === copyLineUp ? "ArrowUp" : "ArrowDown";
      return { ...binding, linux: `Ctrl-Shift-Alt-${arrow}` };
    }
    return binding;
  });

/** Every key the editor handles itself; the app keymap must stay clear of them (keymap test). */
export const EDITOR_KEYMAP: readonly KeyBinding[] = [
  ...EDITOR_DEFAULT_KEYMAP,
  ...historyKeymap,
  ...foldKeymap,
  indentWithTab,
];

export function editorExtensions(
  callbacks: EditorCallbacks = {},
  label = "",
  indentation: Indentation = DEFAULT_INDENTATION,
  large = false,
): Extension[] {
  return [
    lineNumbers(),
    highlightActiveLineGutter(),
    activeLineHighlight,
    drawSelection(),
    multiCursorExtensions(),
    history(),
    // Large files (m1-large-file-mode): no folding and no bracket matching, which scan the text.
    large ? largeExtensions() : [foldGutter(), indentationFolding, bracketMatching()],
    indentationCompartment.of(indentationExtensions(indentation)),
    localized.of(localizedExtensions(label)),
    // Tab indents; Esc then Tab moves focus out (CodeMirror's accessible tab handling).
    keymap.of([...EDITOR_KEYMAP]),
    tokenTheme,
    // Syntax colors (m1-syntax-highlighting); a document's language is added by its editor.
    syntaxColors(),
    highlightExtensions(),
    completionExtensions(),
    findExtensions(),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) callbacks.onDocChanged?.(update);
      // A new indentation changes how tabs count in the column.
      const reconfigured = update.transactions.some((tr) => tr.reconfigured);
      if (update.docChanged || update.selectionSet || reconfigured) {
        callbacks.onCursor?.(cursorOf(update.state));
      }
    }),
  ];
}

/**
 * A document's editor state; `readOnly` (binary files) still allows selecting and copying.
 * `large` turns on large-file mode (m1-large-file-mode).
 */
export function createEditorState(
  text: string | Text,
  callbacks: EditorCallbacks = {},
  label = "",
  readOnly = false,
  indentation: Indentation = DEFAULT_INDENTATION,
  large = false,
): EditorState {
  const extensions = editorExtensions(callbacks, label, indentation, large);
  if (readOnly) extensions.push(EditorState.readOnly.of(true));
  return EditorState.create({ doc: text, extensions });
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
