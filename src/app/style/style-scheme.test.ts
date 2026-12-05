import { describe, expect, it } from "vitest";
import { applyPalette, createSchemeController, parseSchemeSetting, resolveScheme } from "./scheme";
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
    expect(controller.current()).toEqual({ scheme: "light", source: "system" });
    expect(events).toEqual([
      ["ui.colorScheme", { scheme: "light", source: "system" }],
      ["ui.colorScheme", { scheme: "dark", source: "system" }],
      ["ui.colorScheme", { scheme: "light", source: "system" }],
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
    expect(controller.current()).toEqual({ scheme: "dark", source: "system" });
    expect(events).toEqual([
      ["ui.colorScheme", { scheme: "dark", source: "system" }],
      ["ui.colorScheme", { scheme: "light", source: "setting" }],
      ["ui.colorScheme", { scheme: "dark", source: "system" }],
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
});
