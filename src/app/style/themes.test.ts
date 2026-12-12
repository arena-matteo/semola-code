// The theme engine (m1-themes, THINK decisions 1 and 2).
import { describe, expect, it } from "vitest";
import {
  COLOR_IDS,
  PALETTE_KEYS,
  SYNTAX_SCOPES,
  opaque,
  parseColor,
  parseTheme,
  themeJson,
} from "./themes";
import { PALETTES } from "./tokens";
import classicLight from "../../themes/semola-classic-light.json";
import classicDark from "../../themes/semola-classic-dark.json";

describe("colors", () => {
  it("reads #RGB, #RGBA, #RRGGBB and #RRGGBBAA, nothing else", () => {
    expect(parseColor("#fff")).toEqual({ r: 255, g: 255, b: 255, a: 1 });
    expect(parseColor("#0f08")).toEqual({ r: 0, g: 255, b: 0, a: 0x88 / 255 });
    expect(parseColor("#1A2b3C")).toEqual({ r: 26, g: 43, b: 60, a: 1 });
    expect(parseColor("#00000080")!.a).toBeCloseTo(0.502, 3);
    for (const bad of ["red", "#12", "#12345", "1a2b3c", 0, null, "#gggggg"])
      expect(parseColor(bad)).toBeNull();
  });

  it("composites a translucent color over the background", () => {
    const white = parseColor("#ffffff")!;
    expect(opaque(parseColor("#000000")!, white)).toBe("#000000");
    expect(opaque(parseColor("#00000080")!, white)).toBe("#7f7f7f");
    expect(opaque(parseColor("#ff000000")!, white)).toBe("#ffffff");
  });
});

describe("parseTheme", () => {
  it("Semola Classic is complete and is the app's default palette", () => {
    for (const [json, scheme] of [
      [classicLight, "light"],
      [classicDark, "dark"],
    ] as const) {
      const theme = parseTheme(json, null);
      expect(theme).toMatchObject({
        type: scheme,
        family: "semola-classic",
        issues: [],
        missing: [],
      });
      expect(theme.palette).toEqual(PALETTES[scheme]);
      // Written back, it is the same file.
      expect(themeJson(theme.name, theme.family, scheme, theme.palette)).toEqual(json);
    }
  });

  it("maps VS Code ids and semola.<token>; the latter wins; unknown keys are ignored", () => {
    const theme = parseTheme(
      {
        name: "Test",
        type: "dark",
        family: "test",
        colors: {
          "editor.background": "#101010",
          "sideBar.background": "#202020",
          "semola.sidebarBg": "#303030",
          "editorError.foreground": "#ff0000",
          "semola.nothing": "#ff0000",
        },
        semanticHighlighting: true,
      },
      PALETTES,
    );
    expect(theme.issues).toEqual([]);
    expect(theme.palette.editorBg).toBe("#101010");
    expect(theme.palette.sidebarBg).toBe("#303030");
    // Not set: the base palette of the same type.
    expect(theme.palette.statusBg).toBe(PALETTES.dark.statusBg);
    expect(theme.missing).toContain("statusBg");
    expect(theme.missing).not.toContain("editorBg");
  });

  it("composites translucent colors over the theme's editor background", () => {
    const theme = parseTheme(
      {
        type: "light",
        colors: { "editor.background": "#000000", "editor.lineHighlightBackground": "#ffffff80" },
      },
      PALETTES,
    );
    expect(theme.palette.activeLineBg).toBe("#808080");
  });

  it("reports values that are not colors and a missing or wrong type", () => {
    const theme = parseTheme({ colors: { "editor.background": "blue" } }, PALETTES, "fam");
    expect(theme.issues).toEqual(["type", "colors.editor.background"]);
    expect(theme).toMatchObject({ type: "dark", family: "fam", name: "fam" });
    expect(parseTheme("x", PALETTES).issues).toContain("not an object");
    expect(parseTheme({ type: "light", family: "Bad Name" }, PALETTES, "ok").family).toBe("ok");
  });

  it("tokenColors: the most specific scope wins, later rules win ties, parents apply", () => {
    const theme = parseTheme(
      {
        type: "dark",
        tokenColors: [
          { settings: { foreground: "#eeeeee" } },
          { scope: "keyword", settings: { foreground: "#111111" } },
          {
            scope: ["comment", "string"],
            settings: { foreground: "#222222", fontStyle: "italic" },
          },
          { scope: "string, constant.numeric", settings: { foreground: "#333333" } },
          { scope: "source.js entity.name.function", settings: { foreground: "#444444" } },
          { scope: "entity.name.function.member", settings: { foreground: "#555555" } },
          { scope: "storage.type.annotation", settings: { foreground: "#666666" } },
          { scope: "invalid", settings: { foreground: "nope" } },
        ],
      },
      PALETTES,
    );
    const p = theme.palette;
    expect(p.editorText).toBe("#eeeeee");
    expect(p.syntaxKeyword).toBe("#111111");
    // keyword.control and keyword.operator inherit from keyword.
    expect(p.syntaxControl).toBe("#111111");
    expect(p.syntaxOperator).toBe("#111111");
    expect(p.syntaxComment).toBe("#222222");
    expect(p.syntaxString).toBe("#333333");
    expect(p.syntaxNumber).toBe("#333333");
    // A selector applies by its last part; a more specific scope does not color its parent.
    expect(p.syntaxFunction).toBe("#444444");
    expect(p.syntaxMeta).toBe("#666666");
    expect(p.syntaxInvalid).toBe(PALETTES.dark.syntaxInvalid);
  });

  it("every syntax token has scopes and every chrome token one way to be written", () => {
    for (const key of PALETTE_KEYS.filter((k) => k.startsWith("syntax")))
      expect(SYNTAX_SCOPES[key as keyof typeof SYNTAX_SCOPES].length).toBeGreaterThan(0);
    expect(new Set(COLOR_IDS.map(([id]) => id)).size).toBe(COLOR_IDS.length);
    const json = themeJson("X", "x", "dark", PALETTES.dark);
    expect(Object.keys(json.colors as object)).toHaveLength(40);
    expect(json.tokenColors).toHaveLength(17);
  });
});

// m1-title-bar (THINK decision 3): the title bar follows the theme.
describe("title-bar colors", () => {
  it("are read from the VS Code titleBar ids", () => {
    const theme = parseTheme(
      {
        type: "dark",
        colors: {
          "titleBar.activeBackground": "#102030",
          "titleBar.activeForeground": "#f0f0f0",
          "titleBar.inactiveForeground": "#a0a0a0",
        },
      },
      PALETTES,
    );
    expect([theme.palette.titleBg, theme.palette.titleText, theme.palette.titleMuted]).toEqual([
      "#102030",
      "#f0f0f0",
      "#a0a0a0",
    ]);
  });

  it("left out, come from the theme's own tab strip, not from Semola Classic", () => {
    const theme = parseTheme(
      {
        type: "dark",
        colors: {
          "editorGroupHeader.tabsBackground": "#011627",
          "tab.activeForeground": "#d6deeb",
          "semola.sidebarMuted": "#8899aa",
        },
      },
      PALETTES,
    );
    expect(theme.palette.titleBg).toBe("#011627");
    expect(theme.palette.titleText).toBe("#d6deeb");
    expect(theme.palette.titleMuted).toBe("#8899aa");
    expect(theme.missing).toContain("titleBg");
    // Nothing set: the base's tab strip, so Semola Classic's own title colors.
    const empty = parseTheme({ type: "light" }, PALETTES);
    expect(empty.palette.titleBg).toBe(PALETTES.light.tabsBg);
    expect(PALETTES.light.titleBg).toBe(PALETTES.light.tabsBg);
  });
});
