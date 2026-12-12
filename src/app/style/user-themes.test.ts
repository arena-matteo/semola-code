// The user's themes (m1-themes, THINK decision 6).
import { describe, expect, it } from "vitest";
import { createSchemeController } from "./scheme";
import { familyFromFile, loadUserThemes, parseUserThemes, readable } from "./user-themes";
import { BUNDLED_FAMILIES, BUNDLED_THEMES } from "./bundled-themes";
import type { UserThemes } from "../../lib/ipc/types";

const found: UserThemes = {
  themes: [
    {
      file: "Night-Owl-Dark.json",
      json: { name: "Night Owl Dark", type: "dark", colors: { "editor.background": "#011627" } },
    },
    { file: "night-owl-light.json", json: { name: "Night Owl Light", type: "light" } },
    {
      file: "pale.json",
      json: {
        name: "Pale",
        type: "light",
        family: "pale",
        colors: { "editor.foreground": "#eeeeee", "editor.background": "oops" },
      },
    },
  ],
  errors: [{ file: "broken.json", error: "invalid JSON at line 1" }],
  skipped: 2,
};

describe("user themes", () => {
  it("names a family from the file name when the theme has none", () => {
    expect(familyFromFile("Night-Owl-Dark.json")).toBe("night-owl");
    expect(familyFromFile("my_theme light.JSON")).toBe("my-theme");
    expect(familyFromFile("Ünïcode.json")).toBe("n-code");
    expect(familyFromFile("---.json")).toBe("theme");
  });

  it("parses, pairs and logs without content", () => {
    const events: [string, unknown][] = [];
    const themes = parseUserThemes(found, (name, fields) => events.push([name, fields]));
    expect(themes.map((t) => [t.family, t.type])).toEqual([
      ["night-owl", "dark"],
      ["night-owl", "light"],
      ["pale", "light"],
    ]);
    expect(themes[0]!.palette.editorBg).toBe("#011627");
    expect(events).toEqual([
      ["theme.user", { file: "broken.json", error: "invalid JSON at line 1" }],
      ["theme.user", { file: "pale.json", issues: 1 }],
      ["theme.users", { count: 3, errors: 1, skipped: 2, lowContrast: 1 }],
    ]);
    expect(JSON.stringify(events)).not.toContain("#011627");
  });

  it("every bundled theme is readable; a pale one is not", () => {
    expect(BUNDLED_THEMES.every(readable)).toBe(true);
    const [, , pale] = parseUserThemes(found, () => undefined);
    expect(readable(pale!)).toBe(false);
  });

  it("gives the families to the controller; a failure keeps the previous ones", async () => {
    const root = document.createElement("div");
    const controller = createSchemeController({ root, media: null, log: () => undefined });
    await loadUserThemes(controller, { io: async () => found, log: () => undefined });
    expect(controller.families().map((f) => f.id)).toEqual([
      ...BUNDLED_FAMILIES.map((f) => f.id),
      "night-owl",
      "pale",
    ]);
    const events: [string, unknown][] = [];
    await loadUserThemes(controller, {
      io: () => Promise.reject(new Error("io")),
      log: (name, fields) => events.push([name, fields]),
    });
    expect(controller.families()).toHaveLength(BUNDLED_FAMILIES.length + 2);
    expect(events).toEqual([["theme.users", { outcome: "failed" }]]);
    await expect(loadUserThemes(null)).resolves.toBeUndefined();
  });
});
