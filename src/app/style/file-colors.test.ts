// The colors of files and folders over every bundled theme (m1-file-icons, AC1).
import { describe, expect, it } from "vitest";
import {
  faintColors,
  FILE_CATEGORIES,
  fileColors,
  MIN_CONTRAST,
  SIDEBAR,
} from "../../lib/ui/file-colors";
import { BUNDLED_THEMES } from "./bundled-themes";
import { contrast, cssVariable } from "./tokens";
import { opaque, parseColor, type PaletteKey, type Theme } from "./themes";

const reader =
  (theme: Theme, palette: Record<string, string> = {}) =>
  (name: string) =>
    palette[name] ??
    Object.entries(theme.palette).find(([key]) => cssVariable(key as PaletteKey) === name)?.[1] ??
    "";

/** The backgrounds of a row: plain, hovered, selected. */
const backgrounds = (theme: Theme) => {
  const base = parseColor(theme.palette.sidebarBg)!;
  return [
    theme.palette.sidebarBg,
    ...SIDEBAR.overlays.map((o) => opaque({ ...parseColor(o.color)!, a: o.alpha }, base)),
  ];
};

describe.each(BUNDLED_THEMES.map((t) => [t.name, t] as const))("%s", (_name, theme) => {
  it("every color can be read on a plain, a hovered and a selected row", () => {
    const colors = fileColors(reader(theme))!;
    const failing = Object.entries(colors).flatMap(([category, color]) =>
      backgrounds(theme)
        .map((bg) => [category, color, bg, contrast(color, bg)] as const)
        .filter(([, , , ratio]) => ratio < MIN_CONTRAST),
    );
    expect(failing).toEqual([]);
  });

  it("the names of hidden entries are fainter and can still be read", () => {
    const colors = fileColors(reader(theme))!;
    const faint = faintColors(reader(theme))!;
    for (const [category, color] of Object.entries(faint)) {
      for (const under of backgrounds(theme))
        expect(contrast(color, under), category).toBeGreaterThanOrEqual(MIN_CONTRAST);
      const bg = theme.palette.sidebarBg;
      const own = contrast(colors[category as keyof typeof colors], bg);
      expect(contrast(color, bg), category).toBeLessThanOrEqual(own + 0.01);
    }
  });

  it("the categories stay different colors", () => {
    const colors = fileColors(reader(theme))!;
    expect(new Set(Object.values(colors)).size).toBeGreaterThanOrEqual(6);
  });

  it("a palette's unreadable colors are made readable too", () => {
    const bg = theme.palette.sidebarBg;
    const palette = Object.fromEntries(
      Object.values(FILE_CATEGORIES).map(([category]) => [`--wb-syntax-c-${category}`, bg]),
    );
    for (const color of Object.values(fileColors(reader(theme, palette))!))
      for (const under of backgrounds(theme))
        expect(contrast(color, under)).toBeGreaterThanOrEqual(MIN_CONTRAST);
  });
});

describe("fileColors", () => {
  const theme = BUNDLED_THEMES.find((t) => t.name === "Modern Dark")!;

  it("takes the palette's color before the theme's", () => {
    const plain = fileColors(reader(theme))!;
    expect(plain.string).toBe(theme.palette.syntaxString);
    const colored = fileColors(reader(theme, { "--wb-syntax-c-string": "#ffcc00" }))!;
    expect(colored.string).toBe("#ffcc00");
    expect(colored.number).toBe(plain.number);
  });

  it("gives nothing where the theme is not known", () => {
    expect(fileColors(() => "")).toBeNull();
  });
});
