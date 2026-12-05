import { describe, expect, it } from "vitest";
import { PALETTES, TEXT_ON, contrast, cssVariable, type Palette } from "./tokens";

describe("style tokens", () => {
  it("light and dark palettes have the same keys and only #rrggbb values", () => {
    const keys = Object.keys(PALETTES.light).sort();
    expect(Object.keys(PALETTES.dark).sort()).toEqual(keys);
    for (const palette of Object.values(PALETTES)) {
      for (const value of Object.values(palette)) expect(value).toMatch(/^#[0-9a-f]{6}$/);
    }
  });

  it("contrast() follows WCAG 2", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#777777")).toBe(1);
    expect(contrast("#767676", "#ffffff")).toBeCloseTo(4.54, 2);
    expect(() => contrast("red", "#ffffff")).toThrow();
  });

  for (const scheme of ["light", "dark"] as const) {
    it(`every text token reaches 4.5:1 on its backgrounds (${scheme})`, () => {
      const p: Palette = PALETTES[scheme];
      const failing = TEXT_ON.map(
        ([text, bg]) => [text, bg, contrast(p[text], p[bg])] as const,
      ).filter(([, , ratio]) => ratio < 4.5);
      expect(failing).toEqual([]);
    });
  }

  it("maps tokens to CSS custom properties", () => {
    expect(cssVariable("sidebarBg")).toBe("--wb-sidebar-bg");
    expect(cssVariable("notPortableDot")).toBe("--wb-not-portable-dot");
    expect(cssVariable("accent")).toBe("--wb-accent");
  });
});
