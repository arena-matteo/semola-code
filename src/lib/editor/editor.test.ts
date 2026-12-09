import { afterEach, describe, expect, it, vi } from "vitest";
import { foldable } from "@codemirror/language";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView, type ViewUpdate } from "@codemirror/view";
import { setCurrentLocale } from "../i18n/state.svelte";
import {
  CM_PHRASES,
  createEditBatcher,
  createEditorState,
  cursorOf,
  selectedCount,
  phrases,
  relocalize,
} from "./editor";

/** The fold range of 1-based line `n`, or null. */
function foldOf(state: EditorState, n: number) {
  const line = state.doc.line(n);
  return foldable(state, line.from, line.to);
}

afterEach(() => {
  vi.useRealTimers();
  setCurrentLocale("en");
});

describe("editor set-up", () => {
  it("translates every CodeMirror phrase it uses through t()", () => {
    const table = phrases();
    expect(Object.keys(table)).toEqual([...CM_PHRASES]);
    for (const phrase of CM_PHRASES) expect(table[phrase]).toBe(phrase); // English catalog
    const state = createEditorState("x");
    expect(state.phrase("Fold line")).toBe("Fold line");
  });

  it("re-translates an open editor's phrases and label without touching its text or history", () => {
    const view = new EditorView({ state: createEditorState("abc", {}, "Text of a.txt") });
    view.dispatch({ changes: { from: 3, insert: "d" } });
    setCurrentLocale("it");
    relocalize(view, "Testo di a.txt");
    expect(view.state.phrase("Fold line")).toBe("Comprimi riga");
    expect(view.state.phrase("Selection deleted")).toBe("Selezione eliminata");
    expect(view.contentDOM.getAttribute("aria-label")).toBe("Testo di a.txt");
    expect(view.state.doc.toString()).toBe("abcd");
    expect(phrases()["unfold"]).toBe("espandi");
    view.destroy();
  });

  it("folds indented blocks, skipping inner blank lines but not trailing ones", () => {
    const text = ["def f():", "    a = 1", "", "    b = 2", "", "top", "    only", "last"].join(
      "\n",
    );
    const state = createEditorState(text);
    const doc = state.doc;
    expect(foldOf(state, 1)).toEqual({ from: doc.line(1).to, to: doc.line(4).to });
    expect(foldOf(state, 2)).toBeNull(); // same indent below
    expect(foldOf(state, 3)).toBeNull(); // blank line
    expect(foldOf(state, 6)).toEqual({ from: doc.line(6).to, to: doc.line(7).to });
    expect(foldOf(state, 8)).toBeNull(); // last line
  });

  it("counts tabs as four columns, for folding and for the cursor column", () => {
    const state = createEditorState("if x:\n\tdo()\n    more()\nend");
    expect(foldOf(state, 1)).toEqual({ from: 5, to: state.doc.line(3).to });
    const at = (pos: number) => cursorOf(state.update({ selection: { anchor: pos } }).state);
    expect(at(0)).toEqual({ line: 1, col: 1, selected: 0 });
    expect(at(7)).toEqual({ line: 2, col: 5, selected: 0 }); // after the tab
    expect(at(state.doc.length)).toEqual({ line: 4, col: 4, selected: 0 });
  });

  it("counts the selected characters over every range, a line break as one", () => {
    const state = createEditorState("caffè\nπ = 3");
    const at = (anchor: number, head: number) =>
      cursorOf(state.update({ selection: { anchor, head } }).state).selected;
    expect(at(0, 5)).toBe(5);
    expect(at(7, 3)).toBe(4); // "fè\nπ", backwards
    expect(at(2, 2)).toBe(0);
    const multi = EditorState.create({
      doc: "caffè\nπ = 3",
      selection: EditorSelection.create([EditorSelection.range(0, 2), EditorSelection.range(6, 9)]),
      extensions: EditorState.allowMultipleSelections.of(true),
    });
    expect(selectedCount(multi)).toBe(5);
  });

  it("keeps undo history: undo returns to the loaded text", async () => {
    const { undo } = await import("@codemirror/commands");
    let state = createEditorState("ciao");
    state = state.update({ changes: { from: 4, insert: " mondo" } }).state;
    expect(state.doc.toString()).toBe("ciao mondo");
    undo({ state, dispatch: (tr) => (state = tr.state) });
    expect(state.doc.toString()).toBe("ciao");
  });

  it("batches edits for the log after one second without typing, or on flush", () => {
    vi.useFakeTimers();
    const batches: unknown[] = [];
    const batcher = createEditBatcher((changes) => batches.push(changes));
    let state = EditorState.create({ doc: "ab" });
    const edit = (spec: TransactionSpec) => {
      const tr = state.update(spec);
      state = tr.state;
      batcher.add({ changes: tr.changes } as ViewUpdate);
    };
    edit({ changes: { from: 2, insert: "c" } });
    vi.advanceTimersByTime(900);
    edit({ changes: { from: 0, to: 1, insert: "X" } });
    vi.advanceTimersByTime(900);
    expect(batches).toEqual([]);
    vi.advanceTimersByTime(100);
    expect(batches).toEqual([
      [
        { from: 2, to: 2, insert: "c" },
        { from: 0, to: 1, insert: "X" },
      ],
    ]);
    edit({ changes: { from: 3, insert: "\nd" } });
    batcher.flush();
    batcher.flush(); // nothing pending: no empty batch
    expect(batches.at(-1)).toEqual([{ from: 3, to: 3, insert: "\nd" }]);
    expect(batches).toHaveLength(2);
  });
});
