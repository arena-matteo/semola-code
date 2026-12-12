// Coverage of syntax highlighting (m1-syntax-highlighting, THINK decisions 1, 4, 7): every registry
// language resolves to a loader or is explicitly plain text, every loader is used and really loads
// a CodeMirror Language that parses text. With HIGHLIGHT_COVERAGE_OUT set, the counts are written
// to that file as the coverage report.
import { describe, expect, it } from "vitest";
import { Language } from "@codemirror/language";
import { languages } from "../languages";
import { LOADERS, PLAIN_MODES, highlightKey, loadHighlight } from "./highlight";

const FIRST_PARTY = /@codemirror\/lang-/;

describe("highlight coverage", () => {
  it("every registry language has a highlighter or is explicitly plain", () => {
    const unresolved = languages
      .filter((l) => l.loader !== null && !PLAIN_MODES.has(l.loader))
      .filter((l) => highlightKey(l) === null)
      .map((l) => `${l.id} (${l.loader} ${l.mime})`);
    expect(unresolved).toEqual([]);
  });

  it("every loader serves at least one registry language", () => {
    const used = new Set(languages.map((l) => highlightKey(l)).filter((k) => k !== null));
    expect(Object.keys(LOADERS).filter((k) => !used.has(k))).toEqual([]);
  });

  it("languages without a mode and plain modes have no loader", () => {
    expect(highlightKey({ loader: null, mime: null })).toBeNull();
    for (const mode of PLAIN_MODES)
      expect(highlightKey({ loader: mode, mime: "text/x" })).toBeNull();
    expect(loadHighlight({ loader: "rst", mime: "text/x-rst" })).toBeNull();
  });

  it("every loader loads a Language that parses text", async () => {
    const failed: string[] = [];
    for (const key of Object.keys(LOADERS)) {
      try {
        const language = await LOADERS[key]();
        expect(language).toBeInstanceOf(Language);
        const tree = language.parser.parse('x = 1; // a "b"\nif (y) { return 2 }\n');
        expect(tree.length).toBeGreaterThan(0);
      } catch (e) {
        failed.push(`${key}: ${String(e)}`);
      }
    }
    expect(failed).toEqual([]);
  }, 60_000);

  it("caches a load: the same promise for languages sharing a mode", () => {
    const c = languages.find((l) => l.id === "c")!;
    const cpp = languages.find((l) => l.id === "cpp")!;
    expect(loadHighlight(c)).toBe(loadHighlight(c));
    expect(loadHighlight(c)).not.toBe(loadHighlight(cpp));
  });

  it("writes the coverage report", async () => {
    const withMode = languages.filter((l) => l.loader !== null);
    const highlighted = withMode.filter((l) => highlightKey(l) !== null);
    const plainModes = withMode.filter((l) => highlightKey(l) === null);
    const source = (l: (typeof languages)[number]) => LOADERS[highlightKey(l)!].toString();
    const firstParty = highlighted.filter((l) => FIRST_PARTY.test(source(l)));
    const lines = [
      `Syntax highlighting coverage (registry ${languages.length} languages)`,
      `highlighted: ${highlighted.length} (first-party parsers ${firstParty.length}, legacy modes ${highlighted.length - firstParty.length})`,
      `loaders: ${Object.keys(LOADERS).length} (mode, MIME) pairs`,
      `plain, mode without a CodeMirror 6 port: ${plainModes.length} (${plainModes.map((l) => `${l.name} [${l.loader}]`).join(", ")})`,
      `plain, no mode in Linguist: ${languages.length - withMode.length}`,
      "",
      "highlighted languages (id: loader key):",
      ...highlighted.map((l) => `  ${l.id}: ${highlightKey(l)}`),
    ];
    expect(highlighted.length + plainModes.length + languages.length - withMode.length).toBe(
      languages.length,
    );
    const out = (import.meta.env as Record<string, string | undefined>).HIGHLIGHT_COVERAGE_OUT;
    if (out) {
      // Node's fs, without Node's types in the browser-targeted tsconfig.
      const fsModule = "node:fs";
      const fs = (await import(/* @vite-ignore */ fsModule)) as {
        writeFileSync(path: string, text: string): void;
      };
      fs.writeFileSync(out, lines.join("\n") + "\n");
    }
  });
});
