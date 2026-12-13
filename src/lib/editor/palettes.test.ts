// Syntax palettes (m1-syntax-palettes, THINK decisions 1 and 2): categories with fallbacks, the
// palette model and its stylesheet.
import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { highlightingFor } from "@codemirror/language";
import { tags as t, type Tag } from "@lezer/highlight";
import {
  CATEGORY_IDS,
  SYNTAX_CATEGORIES,
  categoryColor,
  categoryVariable,
  syntaxColors,
  syntaxStyle,
} from "./syntax";
import {
  mergeLayers,
  paletteCss,
  paletteId,
  parsePalette,
  serializePalette,
  type SyntaxPalette,
} from "./palettes";
import { applyHighlight, highlightExtensions } from "./highlight";

/** The theme token a tag shows when no palette sets anything: the last var() of its rule. */
function themeTokenOf(tag: Tag): string | null {
  const cls = syntaxStyle.style([tag]);
  if (!cls) return null;
  const rules = syntaxStyle.module!.getRules().split("}");
  for (const name of cls.split(" ")) {
    const rule = rules.find((r) => r.includes(`.${name}`) && /color:/.test(r));
    const token = /var\(--wb-syntax-([a-z]+)\)/.exec(rule ?? "")?.[1];
    if (token) return token;
  }
  return null;
}

// The 17-token mapping before the categories (m1-syntax-highlighting), as tag → token.
const BEFORE: [Tag, string][] = [
  [t.keyword, "keyword"],
  [t.modifier, "keyword"],
  [t.definitionKeyword, "keyword"],
  [t.moduleKeyword, "keyword"],
  [t.operatorKeyword, "keyword"],
  [t.self, "keyword"],
  [t.null, "keyword"],
  [t.bool, "keyword"],
  [t.atom, "keyword"],
  [t.controlKeyword, "control"],
  [t.string, "string"],
  [t.special(t.string), "string"],
  [t.character, "string"],
  [t.attributeValue, "string"],
  [t.docString, "string"],
  [t.number, "number"],
  [t.integer, "number"],
  [t.float, "number"],
  [t.unit, "number"],
  [t.comment, "comment"],
  [t.lineComment, "comment"],
  [t.blockComment, "comment"],
  [t.docComment, "comment"],
  [t.typeName, "type"],
  [t.className, "type"],
  [t.namespace, "type"],
  [t.standard(t.typeName), "type"],
  [t.function(t.variableName), "function"],
  [t.function(t.propertyName), "function"],
  [t.function(t.definition(t.variableName)), "function"],
  [t.variableName, "variable"],
  [t.definition(t.variableName), "variable"],
  [t.labelName, "variable"],
  [t.local(t.variableName), "variable"],
  [t.constant(t.variableName), "variable"],
  [t.propertyName, "property"],
  [t.definition(t.propertyName), "property"],
  [t.operator, "operator"],
  [t.compareOperator, "operator"],
  [t.derefOperator, "operator"],
  [t.punctuation, "punctuation"],
  [t.bracket, "punctuation"],
  [t.paren, "punctuation"],
  [t.tagName, "tag"],
  [t.attributeName, "attribute"],
  [t.meta, "meta"],
  [t.annotation, "meta"],
  [t.macroName, "meta"],
  [t.escape, "meta"],
  [t.regexp, "meta"],
  [t.heading, "heading"],
  [t.link, "link"],
  [t.url, "link"],
  [t.invalid, "invalid"],
  [t.deleted, "invalid"],
];

const palette = (over: Partial<SyntaxPalette> = {}): SyntaxPalette => ({
  version: 1,
  id: "p",
  name: "P",
  light: {},
  dark: {},
  languages: {},
  ...over,
});

describe("categories", () => {
  it("are 32, unique, each with a variable and a fallback chain to a theme token", () => {
    expect(CATEGORY_IDS).toHaveLength(32);
    expect(new Set(CATEGORY_IDS).size).toBe(32);
    expect(categoryVariable("functionCall")).toBe("--wb-syntax-c-function-call");
    expect(categoryColor("derefOperator")).toBe(
      "var(--wb-syntax-c-deref-operator, var(--wb-syntax-c-operator, var(--wb-syntax-operator)))",
    );
    for (const c of SYNTAX_CATEGORIES)
      expect(categoryColor(c.id)).toContain(`var(--wb-syntax-${c.token})`);
  });

  // Headings and links: before, a second rule (bold, underline) replaced their color rule.
  it("with no palette every tag shows the theme token it showed before", () => {
    for (const [tag, token] of BEFORE)
      expect([String(tag), themeTokenOf(tag)]).toEqual([String(tag), token]);
  });

  it("the most specific category wins", () => {
    const state = EditorState.create({ extensions: [syntaxColors()] });
    const call = highlightingFor(state, [t.function(t.variableName)]);
    const definition = highlightingFor(state, [t.function(t.definition(t.variableName))]);
    const variable = highlightingFor(state, [t.variableName]);
    const primitive = highlightingFor(state, [t.standard(t.typeName)]);
    expect(
      new Set([call, definition, variable, primitive, highlightingFor(state, [t.typeName])]).size,
    ).toBe(5);
    expect(highlightingFor(state, [t.derefOperator])).not.toBe(
      highlightingFor(state, [t.operator]),
    );
  });
});

describe("palette model", () => {
  it("parses, keeps what is valid, lists the rest", () => {
    const { palette: p, issues } = parsePalette({
      version: 1,
      name: " Night Owl ",
      theme: "gruvbox-style",
      light: { keyword: "#AA0000", nope: "#000000", string: "red" },
      dark: { functionCall: "#ffaa00" },
      languages: {
        python: { light: { keyword: "#0000aa" } },
        'x"] {} body {': { light: { keyword: "#000000" } },
        rust: { light: {}, dark: {} },
      },
    });
    expect(p).toEqual({
      version: 1,
      id: "night-owl",
      name: "Night Owl",
      theme: "gruvbox-style",
      light: { keyword: "#aa0000" },
      dark: { functionCall: "#ffaa00" },
      languages: { python: { light: { keyword: "#0000aa" }, dark: {} } },
    });
    expect(issues).toEqual([
      "light.nope: unknown category",
      "light.string: not a #rrggbb color",
      'languages.x"] {} body {: not a language id',
    ]);
    expect(parsePalette({ version: 2, name: "x" }).palette).toBeNull();
    expect(parsePalette({ version: 1 }).palette).toBeNull();
    expect(parsePalette([]).issues).toEqual(["not an object"]);
  });

  it("serializes in a fixed order and reads back the same", () => {
    const p = palette({
      light: { string: "#111111", comment: "#222222" },
      languages: {
        python: { light: { keyword: "#333333" }, dark: {} },
        go: { light: {}, dark: {} },
      },
    });
    const json = serializePalette(p);
    expect(Object.keys(json.light as object)).toEqual(["comment", "string"]);
    expect(json.languages).toEqual({ python: { light: { keyword: "#333333" }, dark: {} } });
    expect(parsePalette(JSON.parse(JSON.stringify(json))).palette).toEqual({
      ...p,
      languages: { python: p.languages.python },
    });
    expect(paletteId("My Dark Night!")).toBe("my-dark-night");
    expect(paletteId("¿¿")).toBe("palette");
  });
});

describe("stylesheet", () => {
  it("is empty without colors; general colors on the root, exceptions on one language", () => {
    expect(paletteCss([], "light")).toBe("");
    expect(paletteCss([palette()], "dark")).toBe("");
    const css = paletteCss(
      [
        palette({
          light: { functionCall: "#ff8800" },
          dark: { functionCall: "#ffaa44" },
          languages: { python: { light: { keyword: "#0000aa" }, dark: {} } },
        }),
      ],
      "light",
    );
    expect(css).toBe(
      ':root { --wb-syntax-c-function-call: #ff8800; }\n.cm-editor[data-language="python"] { --wb-syntax-c-keyword: #0000aa; }',
    );
    expect(paletteCss([palette({ dark: { keyword: "#ffffff" } })], "light")).toBe("");
  });

  it("stacks layers: a higher layer's general color also beats a lower layer's exception", () => {
    const adjustments = palette({
      light: { string: "#111111", keyword: "#222222" },
      languages: { python: { light: { keyword: "#333333", comment: "#444444" }, dark: {} } },
    });
    const active = palette({ light: { keyword: "#555555" } });
    expect(mergeLayers([adjustments, active], "light")).toEqual({
      general: { string: "#111111", keyword: "#555555" },
      languages: { python: { comment: "#444444" } },
    });
    const own = palette({ languages: { python: { light: { keyword: "#666666" }, dark: {} } } });
    expect(mergeLayers([adjustments, active, own], "light").languages.python).toEqual({
      comment: "#444444",
      keyword: "#666666",
    });
  });
});

describe("editors", () => {
  it("carry the language they are highlighted as", async () => {
    const view = new EditorView({
      state: EditorState.create({ doc: "x = 1\n", extensions: [highlightExtensions()] }),
    });
    await applyHighlight(view, { language: "python", large: false });
    expect(view.dom.getAttribute("data-language")).toBe("python");
    await applyHighlight(view, { language: "python", large: true });
    expect(view.dom.hasAttribute("data-language")).toBe(false);
    view.destroy();
  });
});

describe("headings and links", () => {
  it("keep their theme color as well as bold and underline", () => {
    const rules = syntaxStyle.module!.getRules();
    for (const [tag, style] of [
      [t.heading, "font-weight: bold"],
      [t.link, "text-decoration: underline"],
    ] as const) {
      const cls = syntaxStyle.style([tag])!;
      const rule = rules.split("}").find((r) => r.includes(`.${cls}`))!;
      expect(rule).toContain(style);
      expect(rule).toMatch(/color: var\(/);
    }
  });
});
