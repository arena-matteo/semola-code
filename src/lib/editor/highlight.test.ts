// The editor highlights the shown document's language (m1-syntax-highlighting, THINK decision 4):
// loaded on first use and logged once per mode, changed with the document's language, never for
// large documents, plain when the load fails or the document is no longer shown.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import { syntaxTree } from "@codemirror/language";
import { createEditorState } from "./editor";
import { applyHighlight, highlightedAs } from "./highlight";

const events: Array<[string, Record<string, unknown> | undefined]> = [];
vi.mock("../log", () => ({
  logEvent: (name: string, fields?: Record<string, unknown>) => {
    events.push([name, fields]);
    return Promise.resolve();
  },
}));
vi.mock("@codemirror/lang-go", () => {
  throw new Error("chunk failed");
});

const view = (text: string) => new EditorView({ state: createEditorState(text) });
const loads = () => events.filter(([name]) => name === "highlight.load").map(([, f]) => f);

describe("applyHighlight", () => {
  beforeEach(() => {
    events.length = 0;
  });

  it("highlights a document as its language and parses it", async () => {
    const v = view("def f():\n    return 1\n");
    expect(highlightedAs(v.state)).toBeNull();
    await applyHighlight(v, { language: "python", large: false });
    expect(highlightedAs(v.state)).toBe("python");
    expect(syntaxTree(v.state).length).toBeGreaterThan(0);
    expect(loads()).toEqual([
      {
        language: "python",
        mode: "python text/x-python",
        ms: expect.any(Number),
        outcome: "loaded",
      },
    ]);
  });

  it("logs a mode's load once, not for later documents", async () => {
    await applyHighlight(view("x = 1"), { language: "python", large: false });
    await applyHighlight(view("y = 2"), { language: "python", large: false });
    expect(loads()).toEqual([]);
  });

  it("follows a language change and goes plain for a language without a highlighter", async () => {
    const v = view("const a = 1;");
    await applyHighlight(v, { language: "javascript", large: false });
    expect(highlightedAs(v.state)).toBe("javascript");
    await applyHighlight(v, { language: "typescript", large: false });
    expect(highlightedAs(v.state)).toBe("typescript");
    await applyHighlight(v, { language: "text", large: false });
    expect(highlightedAs(v.state)).toBeNull();
    await applyHighlight(v, { language: "no-such-language", large: false });
    expect(highlightedAs(v.state)).toBeNull();
  });

  it("never highlights a large document, and drops a language when it becomes large", async () => {
    const v = view("a: 1\n");
    await applyHighlight(v, { language: "yaml", large: true });
    expect(highlightedAs(v.state)).toBeNull();
    await applyHighlight(v, { language: "yaml", large: false });
    expect(highlightedAs(v.state)).toBe("yaml");
    await applyHighlight(v, { language: "yaml", large: true });
    expect(highlightedAs(v.state)).toBeNull();
  });

  it("leaves the text plain and logs when the load fails", async () => {
    const v = view("package main\n");
    await applyHighlight(v, { language: "go", large: false });
    expect(highlightedAs(v.state)).toBeNull();
    expect(loads()).toEqual([
      { language: "go", mode: "go text/x-go", ms: expect.any(Number), outcome: "failed" },
    ]);
  });

  it("does not apply a language to a document no longer shown", async () => {
    const v = view("fn main() {}\n");
    await applyHighlight(v, { language: "rust", large: false }, () => false);
    expect(highlightedAs(v.state)).toBeNull();
  });

  it("a legacy mode highlights too", async () => {
    const v = view("puts 'hi'\n");
    await applyHighlight(v, { language: "ruby", large: false });
    expect(highlightedAs(v.state)).toBe("ruby");
  });
});
