// Export and import of syntax palettes (m1-syntax-palettes, THINK decision 7).
import { describe, expect, it } from "vitest";
import { exportPalette, importPalette } from "./palette-import";
import { parsePalette, type SyntaxPalette } from "../../lib/editor/palettes";
import { parseJsonc, stripJsonc } from "../../lib/ui/jsonc";

const LANGS = new Set(["python", "javascript"]);
const opts = { id: "x", name: "Imported 1", isLanguage: (id: string) => LANGS.has(id) };

describe("export and import", () => {
  it("round-trips our format as a new palette (id and theme are the importer's)", () => {
    const p: SyntaxPalette = {
      version: 1,
      id: "night",
      name: "Night",
      theme: "modern",
      light: { keyword: "#aa0000" },
      dark: { functionCall: "#ffaa00" },
      languages: { python: { light: { keyword: "#0000aa" }, dark: {} } },
    };
    const text = exportPalette(p);
    expect(text.endsWith("\n")).toBe(true);
    const r = importPalette(JSON.parse(text), { ...opts, id: "night-2" })!;
    expect(r).toMatchObject({ source: "palette-file", colors: 3, ignored: 0 });
    const expected: SyntaxPalette = { ...p, id: "night-2" };
    delete expected.theme;
    expect(r.palette).toEqual(expected);
  });

  it("reads a VS Code theme's tokenColors: specific scopes win, language suffixes become exceptions", () => {
    const r = importPalette(
      {
        name: "Owl",
        type: "dark",
        colors: { "editor.background": "#011627" },
        tokenColors: [
          { scope: "comment", settings: { foreground: "#637777", fontStyle: "italic" } },
          { scope: ["keyword", "storage.type"], settings: { foreground: "#c792ea" } },
          { scope: "keyword.control", settings: { foreground: "#ff5874" } },
          { scope: "entity.name.function", settings: { foreground: "#82aaff" } },
          { scope: "punctuation.accessor", settings: { foreground: "#c792ea80" } },
          { scope: "keyword.control.python", settings: { foreground: "#addb67" } },
          { scope: "source.css entity.name.tag", settings: { foreground: "#ff6363" } },
          { scope: "markup.bold", settings: { foreground: "#ffffff" } },
          { settings: { foreground: "#d6deeb" } },
          { scope: "string", settings: { foreground: "red" } },
        ],
      },
      opts,
    )!;
    expect(r.source).toBe("vscode");
    expect(r.palette.name).toBe("Owl");
    expect(r.palette.light).toEqual({});
    expect(r.palette.dark).toMatchObject({
      comment: "#637777",
      keyword: "#c792ea",
      controlKeyword: "#ff5874",
      functionCall: "#82aaff",
      tag: "#ff6363",
    });
    // Translucent colors are mixed over the theme's editor background.
    expect(r.palette.dark.derefOperator).toBe("#645489");
    expect(r.palette.languages).toEqual({
      python: { light: {}, dark: { controlKeyword: "#addb67" } },
    });
    // markup.bold, the rule without a scope and the non-color are not used.
    expect(r.ignored).toBe(3);
  });

  it("reads semanticTokenColors with modifiers and languages", () => {
    const r = importPalette(
      {
        type: "light",
        semanticTokenColors: {
          "function.declaration": "#111111",
          function: { foreground: "#222222", bold: true },
          "variable.readonly": "#333333",
          "variable.readonly:python": "#444444",
          class: "#555555",
          unknownType: "#666666",
          "variable:cobol": "#777777",
        },
      },
      opts,
    )!;
    expect(r.palette.light).toEqual({
      functionDefinition: "#111111",
      functionCall: "#222222",
      constant: "#333333",
      className: "#555555",
    });
    expect(r.palette.languages).toEqual({ python: { light: { constant: "#444444" }, dark: {} } });
    expect(r.ignored).toBe(2);
    expect(r.palette.name).toBe("Imported 1");
  });

  it("refuses what is neither format; the result always passes the palette parser", () => {
    expect(importPalette([], opts)).toBeNull();
    expect(importPalette({ name: "x" }, opts)).toBeNull();
    expect(importPalette({ version: 1 }, opts)).not.toBeNull();
    const r = importPalette(
      { tokenColors: [{ scope: "comment", settings: { foreground: "#abc" } }] },
      opts,
    )!;
    expect(parsePalette(JSON.parse(exportPalette(r.palette))).issues).toEqual([]);
    expect(r.palette.dark.comment).toBe("#aabbcc");
  });
});

describe("JSON with comments", () => {
  it("drops comments and trailing commas, keeps strings", () => {
    const text = `{
  // a theme
  "name": "a // b /* c */", /* x */
  "list": [1, 2, ],
}`;
    expect(parseJsonc(text)).toEqual({ name: "a // b /* c */", list: [1, 2] });
    expect(stripJsonc('{"a": "q\\"//x"}')).toBe('{"a": "q\\"//x"}');
    expect(() => parseJsonc("{")).toThrow();
  });
});
