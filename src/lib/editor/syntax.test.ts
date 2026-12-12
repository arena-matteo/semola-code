// Syntax colors (m1-syntax-highlighting, THINK decision 5): tags map to the --wb-syntax-* tokens of
// both palettes, and a loaded language's tokens get those colors in the editor.
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { highlightingFor } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import { javascriptLanguage } from "@codemirror/lang-javascript";
import { PALETTES, cssVariable, type Palette } from "../../app/style/tokens";
import { SYNTAX_TAGS, syntaxColors, syntaxStyle } from "./syntax";
import { editorExtensions } from "./editor";

const rules = () => syntaxStyle.module?.getRules() ?? "";

describe("syntax colors", () => {
  it("every syntax token of the palettes has tags, and every tag group a token", () => {
    const tokens = Object.keys(PALETTES.light)
      .filter((k) => k.startsWith("syntax"))
      .map((k) => cssVariable(k as keyof Palette).replace("--wb-syntax-", ""))
      .sort();
    expect(Object.keys(SYNTAX_TAGS).sort()).toEqual(tokens);
  });

  it("colors come from the CSS variables, never fixed values", () => {
    for (const token of Object.keys(SYNTAX_TAGS)) {
      expect(rules()).toContain(`var(--wb-syntax-${token})`);
    }
    expect(rules()).not.toMatch(/color:\s*#/);
  });

  it("keywords, strings and comments get different classes", () => {
    const state = EditorState.create({ extensions: [syntaxColors()] });
    const keyword = highlightingFor(state, [t.keyword]);
    const string = highlightingFor(state, [t.string]);
    const comment = highlightingFor(state, [t.lineComment]);
    expect(keyword).toBeTruthy();
    expect(new Set([keyword, string, comment]).size).toBe(3);
  });

  it("the editor's extensions include the syntax colors", () => {
    const state = EditorState.create({
      doc: "const a = 1; // x",
      extensions: [editorExtensions(), javascriptLanguage],
    });
    expect(highlightingFor(state, [t.keyword])).toBe(syntaxStyle.style([t.keyword]));
  });
});
