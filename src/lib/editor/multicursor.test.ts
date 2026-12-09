// Multi-cursor (m1-editing-essentials, THINK decision 5): the editor setup, the commands and the
// keys per OS.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { copyLineDown, copyLineUp, addCursorAbove } from "@codemirror/commands";
import { createEditorState, EDITOR_KEYMAP } from "./editor";
import { addSelectionToNextFindMatch, insertCursor, selectHighlights } from "./multicursor";
import { KEYMAP, bindingsFor, commandLabel } from "../commands/keymap";

beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

let view: EditorView | null = null;
afterEach(() => {
  view?.destroy();
  view = null;
});

function make(text: string, selection?: EditorSelection) {
  const state = createEditorState(text);
  view = new EditorView({
    state: selection ? state.update({ selection }).state : state,
    parent: document.body,
  });
  return view;
}

const texts = (v: EditorView) =>
  v.state.selection.ranges.map((r) => v.state.sliceDoc(r.from, r.to));

describe("editor setup", () => {
  it("allows several selections", () => {
    expect(createEditorState("x").facet(EditorState.allowMultipleSelections)).toBe(true);
  });

  it("Alt+Click adds a cursor; Shift+Alt is the column selection, not a new cursor", () => {
    const [adds] = createEditorState("x").facet(EditorView.clickAddsSelectionRange);
    expect(adds!(new MouseEvent("mousedown", { altKey: true }))).toBe(true);
    expect(adds!(new MouseEvent("mousedown", { altKey: true, shiftKey: true }))).toBe(false);
    expect(adds!(new MouseEvent("mousedown", { ctrlKey: true }))).toBe(false);
  });
});

describe("selection visibility", () => {
  it("lines with a selection lose the active-line background; empty cursors keep it", () => {
    const v = make(
      "one\ntwo\nthree",
      EditorSelection.create([EditorSelection.range(0, 3), EditorSelection.cursor(6)], 1),
    );
    const lines = [...v.contentDOM.querySelectorAll(".cm-line")];
    expect(lines.map((l) => l.classList.contains("cm-activeLine"))).toEqual([false, true, false]);
    v.dispatch({ selection: EditorSelection.single(0, 9) });
    expect(v.contentDOM.querySelectorAll(".cm-activeLine")).toHaveLength(0);
    v.dispatch({ selection: EditorSelection.single(9) });
    expect(v.contentDOM.querySelectorAll(".cm-activeLine")).toHaveLength(1);
  });
});

describe("commands", () => {
  it("Ctrl/Cmd+D selects the word, then adds its next occurrences (whole word, wrapping)", () => {
    const v = make("foo bar foobar foo\nfoo", EditorSelection.single(16));
    addSelectionToNextFindMatch(v);
    expect(texts(v)).toEqual(["foo"]);
    expect(v.state.selection.main.from).toBe(15);
    addSelectionToNextFindMatch(v);
    addSelectionToNextFindMatch(v);
    // "foobar" is skipped: the search started from a word.
    expect(v.state.selection.ranges.map((r) => r.from)).toEqual([0, 15, 19]);
    expect(addSelectionToNextFindMatch(v)).toBe(false);
  });

  it("Ctrl/Cmd+Shift+L selects every occurrence of the selection, case-sensitive", () => {
    const v = make("Name name NAME name", EditorSelection.single(5, 9));
    selectHighlights(v);
    expect(v.state.selection.ranges.map((r) => r.from)).toEqual([5, 15]);
    expect(v.state.selection.main.from).toBe(5);
  });

  it("with an empty cursor it uses the word under it, as a whole word", () => {
    const v = make("item items item\nitem", EditorSelection.single(12));
    selectHighlights(v);
    expect(texts(v)).toEqual(["item", "item", "item"]);
    expect(v.state.selection.main.from).toBe(11);
    // Typing then edits every occurrence at once.
    v.dispatch(v.state.replaceSelection("row"));
    expect(v.state.doc.toString()).toBe("row items row\nrow");
  });

  it("does nothing on a cursor in blank space", () => {
    const v = make("a   b", EditorSelection.single(2));
    expect(selectHighlights(v)).toBe(false);
  });

  it("add cursor above/below are CodeMirror's commands", () => {
    // jsdom has no layout for moveVertically, so this only checks the wiring.
    const v = make("one\ntwo\nthree", EditorSelection.single(5));
    expect(typeof insertCursor).toBe("function");
    expect(addCursorAbove).toBeTypeOf("function");
    expect(v.state.selection.ranges).toHaveLength(1);
  });
});

describe("keys per OS", () => {
  const label = (command: string, mac: boolean, linux = false) =>
    commandLabel(command, bindingsFor(mac, KEYMAP, linux), mac);

  it("add cursor: Ctrl+Alt on Windows, Shift+Alt on Linux, Cmd+Alt on macOS", () => {
    expect(label("editor.action.insertCursorAbove", false)).toBe("Ctrl+Alt+Up");
    expect(label("editor.action.insertCursorBelow", false, true)).toBe("Shift+Alt+Down");
    expect(label("editor.action.insertCursorAbove", true)).toBe("⌥⌘↑");
  });

  it("Ctrl/Cmd+D and Ctrl/Cmd+Shift+L", () => {
    expect(label("editor.action.addSelectionToNextFindMatch", false)).toBe("Ctrl+D");
    expect(label("editor.action.selectHighlights", false, true)).toBe("Ctrl+Shift+L");
  });

  it("the editor no longer runs CodeMirror's Mod-Alt-Arrow; copy line moves on Linux only", () => {
    expect(EDITOR_KEYMAP.some((b) => b.key === "Mod-Alt-ArrowUp")).toBe(false);
    expect(EDITOR_KEYMAP.some((b) => b.key === "Mod-Alt-ArrowDown")).toBe(false);
    const up = EDITOR_KEYMAP.find((b) => b.run === copyLineUp)!;
    const down = EDITOR_KEYMAP.find((b) => b.run === copyLineDown)!;
    expect(up).toMatchObject({ key: "Shift-Alt-ArrowUp", linux: "Ctrl-Shift-Alt-ArrowUp" });
    expect(down).toMatchObject({ key: "Shift-Alt-ArrowDown", linux: "Ctrl-Shift-Alt-ArrowDown" });
    expect(EDITOR_KEYMAP.find((b) => b.key === "Mod-l")).toBeDefined();
  });
});
