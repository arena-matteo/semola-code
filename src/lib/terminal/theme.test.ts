import { describe, expect, it } from "vitest";
import { ANSI, HUE_LIMIT, HUES, hueDistance, hueOf, terminalColors, THEME_TOKENS } from "./theme";

describe("terminal colors", () => {
  it("take the panel, accent and selection tokens and the scheme's ANSI set", () => {
    const vars: Record<string, string> = {
      "--wb-panel-bg": " #101010",
      "--wb-panel-text": "#eeeeee",
      "--wb-accent": "#ff8800",
      "--wb-selection-bg": "#334455",
    };
    const c = terminalColors("dark", (name) => vars[name] ?? "");
    expect(c.background).toBe("#101010");
    expect(c.foreground).toBe("#eeeeee");
    expect(c.cursor).toBe("#ff8800");
    expect(c.cursorAccent).toBe("#101010");
    expect(c.selectionBackground).toBe("#334455");
    expect(c.red).toBe(ANSI.dark.red);
    expect(terminalColors("light", (name) => vars[name] ?? "").green).toBe(ANSI.light.green);
  });

  it("fall back to readable colors when a token is missing", () => {
    const light = terminalColors("light", () => "");
    const dark = terminalColors("dark", () => "");
    expect(light.background).not.toBe(light.foreground);
    expect(dark.background).not.toBe(dark.foreground);
    expect(light.background).not.toBe(dark.background);
  });

  it("have all sixteen ANSI colors in both sets", () => {
    for (const set of [ANSI.light, ANSI.dark]) {
      expect(Object.keys(set)).toHaveLength(16);
      for (const v of Object.values(set)) expect(v).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});

describe("the sixteen colors from the palette and the theme (CR-002, THINK r5 1)", () => {
  const NAMES = ["red", "yellow", "green", "cyan", "blue", "magenta"] as const;
  const read = (vars: Record<string, string>) => (name: string) => vars[name] ?? "";

  it("takes the nearest hue, whatever the color is used for", () => {
    // As in some themes: strings are red and functions green.
    const c = terminalColors(
      "light",
      read({
        "--wb-syntax-string": "#c41a16",
        "--wb-syntax-function": "#2e7d32",
        "--wb-syntax-keyword": "#777777",
      }),
    );
    expect(c.red).toBe("#c41a16");
    expect(c.green).toBe("#2e7d32");
    // No color near these hues (a gray has none): the fixed ones.
    expect([c.blue, c.magenta, c.yellow, c.cyan]).toEqual([
      ANSI.light.blue,
      ANSI.light.magenta,
      ANSI.light.yellow,
      ANSI.light.cyan,
    ]);
    expect([c.black, c.white]).toEqual([ANSI.light.black, ANSI.light.white]);
  });

  it("prefers the palette to the theme, and uses a color once", () => {
    const c = terminalColors(
      "dark",
      read({
        "--wb-panel-text": "#ffffff",
        "--wb-syntax-keyword": "#ff0000",
        "--wb-syntax-c-comment": "#e06060",
        "--wb-syntax-c-link": "#33a0ff",
        "--wb-syntax-type": "#30c8d8",
      }),
    );
    expect(c.red).toBe("#e06060");
    expect(c.blue).toBe("#33a0ff");
    expect(c.cyan).toBe("#30c8d8"); // not the palette's blue a second time
    // The bright one is the same color, nearer to the text's.
    expect(c.brightRed).toBe("#e99090");
    expect(c.brightGreen).toBe(ANSI.dark.brightGreen);
  });

  it("keeps every color near its hue, or the fixed one", () => {
    const vars = Object.fromEntries(
      THEME_TOKENS.map((name, i) => [
        `--wb-syntax-${name}`,
        `#${((i * 987654) % 0xffffff).toString(16).padStart(6, "0")}`,
      ]),
    );
    const c = terminalColors("dark", read(vars));
    for (const name of NAMES) {
      if (c[name] === ANSI.dark[name]) continue;
      expect(hueDistance(hueOf(c[name])!, HUES[name]), name).toBeLessThanOrEqual(HUE_LIMIT);
    }
  });

  it("reads hues, and none from grays or other notations", () => {
    expect(hueOf("#f00")).toBe(0);
    expect(hueOf("#00ff00")).toBe(120);
    expect(hueOf("#0000ffcc")).toBe(240);
    expect(hueOf("#808080")).toBeNull();
    expect(hueOf("rgb(1, 2, 3)")).toBeNull();
    expect(hueDistance(350, 10)).toBe(20);
  });
});
