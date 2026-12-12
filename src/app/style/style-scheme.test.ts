import { describe, expect, it } from "vitest";
import {
  activeThemeController,
  applyPalette,
  createSchemeController,
  parseSchemeSetting,
  resolveScheme,
  resolveTheme,
  setActiveThemeController,
} from "./scheme";
import { BUNDLED_FAMILIES, families } from "./bundled-themes";
import { parseTheme } from "./themes";
import { PALETTES } from "./tokens";

/** A fake prefers-color-scheme media query whose value the test can flip. */
function fakeMedia(matches: boolean) {
  const listeners = new Set<() => void>();
  return {
    matches,
    addEventListener: (_: string, fn: () => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: () => void) => listeners.delete(fn),
    flip(value: boolean) {
      this.matches = value;
      listeners.forEach((fn) => fn());
    },
    listeners,
  };
}

function setup(prefersDark: boolean) {
  const root = document.createElement("div");
  const media = fakeMedia(prefersDark);
  const events: unknown[] = [];
  const controller = createSchemeController({
    root,
    media: media as unknown as MediaQueryList,
    log: (name, fields) => events.push([name, fields]),
  });
  return { root, media, events, controller };
}

describe("color scheme", () => {
  it("parses the setting, anything invalid meaning system", () => {
    expect(parseSchemeSetting("light")).toBe("light");
    expect(parseSchemeSetting("dark")).toBe("dark");
    expect(parseSchemeSetting("system")).toBe("system");
    for (const bad of [undefined, null, "Dark", "blue", 1, true, {}]) {
      expect(parseSchemeSetting(bad)).toBe("system");
    }
  });

  it("resolves the scheme from the setting and the OS preference", () => {
    expect(resolveScheme("system", false)).toBe("light");
    expect(resolveScheme("system", true)).toBe("dark");
    expect(resolveScheme("light", true)).toBe("light");
    expect(resolveScheme("dark", false)).toBe("dark");
  });

  it("applies every token, color-scheme and data-scheme to the root", () => {
    const root = document.createElement("div");
    applyPalette(root, "dark");
    expect(root.style.getPropertyValue("--wb-editor-bg")).toBe(PALETTES.dark.editorBg);
    expect(root.style.getPropertyValue("--wb-accent")).toBe(PALETTES.dark.accent);
    expect(root.style.colorScheme).toBe("dark");
    expect(root.dataset.scheme).toBe("dark");
    applyPalette(root, "light");
    expect(root.style.getPropertyValue("--wb-editor-bg")).toBe(PALETTES.light.editorBg);
  });

  it("follows the OS preference live while the setting is system", () => {
    const { root, media, events, controller } = setup(false);
    expect(root.dataset.scheme).toBe("light");
    media.flip(true);
    expect(root.dataset.scheme).toBe("dark");
    media.flip(true); // no real change: nothing logged
    media.flip(false);
    expect(controller.current()).toMatchObject({ scheme: "light", source: "system" });
    expect(events).toEqual([
      [
        "ui.theme",
        {
          scheme: "light",
          source: "system",
          family: "semola-classic",
          theme: "Semola Classic Light",
          fallback: false,
        },
      ],
      [
        "ui.theme",
        {
          scheme: "dark",
          source: "system",
          family: "semola-classic",
          theme: "Semola Classic Dark",
          fallback: false,
        },
      ],
      [
        "ui.theme",
        {
          scheme: "light",
          source: "system",
          family: "semola-classic",
          theme: "Semola Classic Light",
          fallback: false,
        },
      ],
    ]);
  });

  it("a light/dark setting wins over the OS until set back to system", () => {
    const { root, media, events, controller } = setup(true);
    controller.setSetting("light");
    expect(root.dataset.scheme).toBe("light");
    media.flip(false);
    media.flip(true);
    expect(root.dataset.scheme).toBe("light");
    controller.setSetting("nonsense");
    expect(controller.current()).toMatchObject({ scheme: "dark", source: "system" });
    expect(events).toEqual([
      [
        "ui.theme",
        {
          scheme: "dark",
          source: "system",
          family: "semola-classic",
          theme: "Semola Classic Dark",
          fallback: false,
        },
      ],
      [
        "ui.theme",
        {
          scheme: "light",
          source: "setting",
          family: "semola-classic",
          theme: "Semola Classic Light",
          fallback: false,
        },
      ],
      [
        "ui.theme",
        {
          scheme: "dark",
          source: "system",
          family: "semola-classic",
          theme: "Semola Classic Dark",
          fallback: false,
        },
      ],
    ]);
  });

  it("without matchMedia it is light; dispose stops listening", () => {
    const root = document.createElement("div");
    createSchemeController({ root, media: null, log: () => undefined });
    expect(root.dataset.scheme).toBe("light");
    const { media, controller } = setup(false);
    expect(media.listeners.size).toBe(1);
    controller.dispose();
    expect(media.listeners.size).toBe(0);
  });

  // m1-themes (THINK decision 4): the family from ui.theme, the variant from the scheme.
  it("applies the family's variant for the scheme and follows both settings", () => {
    const { root, media, events, controller } = setup(false);
    const gruvbox = BUNDLED_FAMILIES.find((f) => f.id === "gruvbox-style")!;
    controller.setFamily("gruvbox-style");
    expect(root.style.getPropertyValue("--wb-editor-bg")).toBe(
      gruvbox.variants.light!.palette.editorBg,
    );
    media.flip(true);
    expect(root.style.getPropertyValue("--wb-syntax-keyword")).toBe(
      gruvbox.variants.dark!.palette.syntaxKeyword,
    );
    expect(controller.current()).toEqual({
      scheme: "dark",
      source: "system",
      family: "gruvbox-style",
      theme: "Gruvbox Style Dark",
      fallback: false,
    });
    expect(events.at(-1)).toEqual(["ui.theme", controller.current()]);
    // Not a string, or empty: the default family.
    controller.setFamily(42);
    expect(controller.family()).toBe("semola-classic");
  });

  it("an unknown family or a missing variant falls back to Semola Classic", () => {
    const { root, controller } = setup(true);
    controller.setFamily("no-such-family");
    expect(controller.current()).toMatchObject({
      family: "no-such-family",
      theme: "Semola Classic Dark",
      fallback: true,
    });
    expect(root.style.getPropertyValue("--wb-editor-bg")).toBe(PALETTES.dark.editorBg);
    const mine = parseTheme({ name: "Mine Light", type: "light", family: "mine" }, PALETTES);
    expect(resolveTheme(families([mine], true), "mine", "dark").fallback).toBe(true);
    expect(resolveTheme(families([mine], true), "mine", "light").theme.name).toBe("Mine Light");
  });

  it("previews a family without logging each row, and restores it", () => {
    const { root, events, controller } = setup(false);
    const before = events.length;
    controller.preview("solarized-style");
    controller.preview("modern");
    expect(controller.current().family).toBe("modern");
    expect(events.length).toBe(before);
    controller.preview(null);
    expect(controller.current().family).toBe("semola-classic");
    expect(root.style.getPropertyValue("--wb-editor-bg")).toBe(PALETTES.light.editorBg);
    // Back to the theme last logged: nothing new.
    expect(events.length).toBe(before);
    // Pick: the family set, then the preview ends; one event.
    controller.preview("modern");
    controller.setFamily("modern");
    controller.preview(null);
    expect(events.length).toBe(before + 1);
    expect(events.at(-1)).toMatchObject(["ui.theme", { family: "modern", theme: "Modern Light" }]);
  });

  it("adds user families after the bundled ones; a bundled id is not replaced", () => {
    const { controller } = setup(false);
    const mine = parseTheme({ name: "Mine Light", type: "light", family: "mine" }, PALETTES);
    const clash = parseTheme({ name: "Fake", type: "light", family: "modern" }, PALETTES);
    controller.setUserFamilies(families([mine, clash], true));
    expect(controller.families().map((f) => f.id)).toEqual([
      ...BUNDLED_FAMILIES.map((f) => f.id),
      "mine",
    ]);
    controller.setFamily("mine");
    expect(controller.current().theme).toBe("Mine Light");
    setActiveThemeController(controller);
    expect(activeThemeController()).toBe(controller);
    setActiveThemeController(null);
  });
});
