// The bundled themes (m1-themes, THINK decision 3): complete, paired, readable.
import { describe, expect, it } from "vitest";
import { BUNDLED_FAMILIES, BUNDLED_THEMES, DEFAULT_FAMILY, families } from "./bundled-themes";
import { PALETTES, TEXT_ON, contrast } from "./tokens";

describe("bundled themes", () => {
  it("are twelve complete themes in six families, each light and dark", () => {
    expect(BUNDLED_THEMES).toHaveLength(12);
    for (const theme of BUNDLED_THEMES) {
      expect(theme.issues, theme.name).toEqual([]);
      expect(theme.missing, theme.name).toEqual([]);
    }
    expect(BUNDLED_FAMILIES.map((f) => f.id)).toEqual([
      "semola-classic",
      "semola",
      "github-style",
      "solarized-style",
      "modern",
      "gruvbox-style",
    ]);
    for (const family of BUNDLED_FAMILIES) {
      expect(family.variants.light?.type).toBe("light");
      expect(family.variants.dark?.type).toBe("dark");
      expect(family.user).toBe(false);
    }
    expect(BUNDLED_FAMILIES[0]!.id).toBe(DEFAULT_FAMILY);
    expect(BUNDLED_FAMILIES[0]!.variants.light!.palette).toEqual(PALETTES.light);
    expect(new Set(BUNDLED_THEMES.map((t) => t.name)).size).toBe(12);
  });

  it.each(BUNDLED_THEMES.map((t) => [t.name, t] as const))(
    "%s: every text token reaches 4.5:1 on its backgrounds",
    (_name, theme) => {
      const failing = TEXT_ON.map(
        ([text, bg]) => [text, bg, contrast(theme.palette[text], theme.palette[bg])] as const,
      ).filter(([, , ratio]) => ratio < 4.5);
      expect(failing).toEqual([]);
    },
  );

  it("the dark variants are darker than the light ones", () => {
    for (const family of BUNDLED_FAMILIES) {
      const light = family.variants.light!.palette.editorBg;
      const dark = family.variants.dark!.palette.editorBg;
      expect(contrast(light, "#000000")).toBeGreaterThan(contrast(dark, "#000000"));
    }
  });

  it("groups themes into families; a later theme replaces an earlier one", () => {
    const [a, b, c] = BUNDLED_THEMES;
    const grouped = families([a!, b!, { ...c!, family: "semola-classic" }], true);
    expect(grouped).toHaveLength(1);
    expect(grouped[0]!.user).toBe(true);
    expect(grouped[0]!.variants.light!.name).toBe(c!.name);
  });
});
