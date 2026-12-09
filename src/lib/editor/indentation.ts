// Per-document indentation (m1-status-bar, THINK decision 3): detected from the file on open,
// changed from the status bar's picker, applied to the editor through a compartment. It changes
// no text and never marks a document modified.
import { indentUnit } from "@codemirror/language";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";

export interface Indentation {
  /** Indent with a tab character instead of spaces. */
  useTabs: boolean;
  /** Spaces per indent level, and the display width of a tab: 1 to 8. */
  size: number;
}

export const DEFAULT_INDENTATION: Indentation = { useTabs: false, size: 4 };
export const INDENT_SIZES = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/** Lines read for detection; enough for any real file's style. */
export const DETECT_LINES = 10_000;

/** Prefer these sizes when deltas tie: the common ones first. */
const PREFERRED = [4, 2, 8, 3, 6, 5, 7, 1];

/**
 * The indentation a text uses:
 * - more lines start with a tab than with spaces: tabs (shown 4 wide);
 * - otherwise spaces, with the size that most often separates the indentation of consecutive
 *   lines (1 to 8; ties prefer 4, then 2, then 8);
 * - no indented line: the default, 4 spaces.
 */
export function detectIndentation(text: string): Indentation {
  let tabs = 0;
  let spaces = 0;
  const deltas = new Map<number, number>();
  let previous = 0;
  const lines = text.split("\n", DETECT_LINES);
  for (const raw of lines) {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line.trim() === "") continue; // blank lines say nothing
    if (line.startsWith("\t")) {
      tabs++;
      previous = -1; // tab lines do not give a space size
      continue;
    }
    const width = line.length - line.trimStart().length;
    // Leading whitespace that mixes in tabs after spaces counts only as spaces before them.
    const lead = line.slice(0, width).split("\t")[0]!.length;
    if (lead > 0) spaces++;
    if (previous >= 0) {
      const delta = Math.abs(lead - previous);
      if (delta >= 1 && delta <= 8) deltas.set(delta, (deltas.get(delta) ?? 0) + 1);
    }
    previous = lead;
  }
  if (tabs === 0 && spaces === 0) return { ...DEFAULT_INDENTATION };
  if (tabs > spaces) return { useTabs: true, size: DEFAULT_INDENTATION.size };
  let best = DEFAULT_INDENTATION.size;
  let bestCount = 0;
  for (const size of PREFERRED) {
    const count = deltas.get(size) ?? 0;
    if (count > bestCount) {
      best = size;
      bestCount = count;
    }
  }
  return { useTabs: false, size: best };
}

/** Holds a document's indentation in its editor state. */
export const indentationCompartment = new Compartment();

export function indentationExtensions(indentation: Indentation): Extension {
  return [
    indentUnit.of(indentation.useTabs ? "\t" : " ".repeat(indentation.size)),
    EditorState.tabSize.of(indentation.size),
  ];
}

/** The indentation an editor state is configured with. */
export function indentationOf(state: EditorState): Indentation {
  const unit = state.facet(indentUnit);
  return unit === "\t"
    ? { useTabs: true, size: state.tabSize }
    : { useTabs: false, size: unit.length };
}

/** Applies an indentation to an open editor; the text and the undo history are untouched. */
export function applyIndentation(view: EditorView, indentation: Indentation): void {
  view.dispatch({
    effects: indentationCompartment.reconfigure(indentationExtensions(indentation)),
  });
}

export const sameIndentation = (a: Indentation, b: Indentation) =>
  a.useTabs === b.useTabs && a.size === b.size;
