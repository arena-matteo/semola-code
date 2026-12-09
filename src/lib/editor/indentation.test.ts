import { describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import { insertNewlineAndIndent } from "@codemirror/commands";
import { indentUnit } from "@codemirror/language";
import {
  DEFAULT_INDENTATION,
  applyIndentation,
  detectIndentation,
  indentationOf,
} from "./indentation";
import { createEditorState } from "./editor";

const lines = (...rows: string[]) => rows.join("\n");

describe("indentation detection", () => {
  it.each([
    ["no indented line", lines("a", "b", ""), { useTabs: false, size: 4 }],
    ["empty text", "", { useTabs: false, size: 4 }],
    [
      "4 spaces",
      lines("if x:", "    a", "    if y:", "        b", "c"),
      { useTabs: false, size: 4 },
    ],
    ["2 spaces", lines("{", "  a: {", "    b: 1", "  }", "}"), { useTabs: false, size: 2 }],
    ["8 spaces", lines("x", "        a", "                b", "c"), { useTabs: false, size: 8 }],
    ["3 spaces", lines("x", "   a", "      b", "   c", "d"), { useTabs: false, size: 3 }],
    ["tabs", lines("fn() {", "\ta", "\tif {", "\t\tb", "\t}", "}"), { useTabs: true, size: 4 }],
    ["CRLF lines", "x\r\n  a\r\n    b\r\n", { useTabs: false, size: 2 }],
    ["blank lines ignored", lines("x", "", "    a", "   ", "    b"), { useTabs: false, size: 4 }],
    // A 2/4 tie prefers 4.
    ["tie prefers 4", lines("x", "    a", "      b", "c"), { useTabs: false, size: 4 }],
    // More space-indented lines than tab-indented ones: spaces.
    ["mostly spaces", lines("x", "  a", "  b", "\tc"), { useTabs: false, size: 2 }],
  ])("%s", (_name, text, expected) => {
    expect(detectIndentation(text)).toEqual(expected);
  });

  it("the default is a copy", () => {
    const detected = detectIndentation("");
    detected.size = 2;
    expect(DEFAULT_INDENTATION.size).toBe(4);
  });
});

describe("indentation in the editor", () => {
  it("a state starts with the given indentation; applying another keeps text and history", () => {
    const state = createEditorState("a\n\tb", {}, "", false, { useTabs: false, size: 2 });
    expect(indentationOf(state)).toEqual({ useTabs: false, size: 2 });
    const view = new EditorView({ state });
    view.dispatch({ changes: { from: 0, insert: "x" } });
    applyIndentation(view, { useTabs: true, size: 8 });
    expect(indentationOf(view.state)).toEqual({ useTabs: true, size: 8 });
    expect(view.state.facet(indentUnit)).toBe("\t");
    expect(view.state.tabSize).toBe(8);
    expect(view.state.doc.toString()).toBe("xa\n\tb");
    view.destroy();
  });

  it("a new line is indented with the document's unit", () => {
    const view = new EditorView({
      state: createEditorState("  a", {}, "", false, { useTabs: false, size: 2 }),
    });
    view.dispatch({ selection: { anchor: 3 } });
    insertNewlineAndIndent(view);
    expect(view.state.doc.toString()).toBe("  a\n  ");
    applyIndentation(view, { useTabs: true, size: 4 });
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "\ta" } });
    view.dispatch({ selection: { anchor: 2 } });
    insertNewlineAndIndent(view);
    expect(view.state.doc.toString()).toBe("\ta\n\t");
    view.destroy();
  });
});
