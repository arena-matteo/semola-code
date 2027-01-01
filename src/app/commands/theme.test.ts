// Color Theme… (m1-themes, THINK decision 5) with a stubbed workbench and a real controller.
import { afterEach, describe, expect, it, vi } from "vitest";
import { setCurrentLocale } from "../../lib/i18n/state.svelte";
import { createSettingsStore } from "../../lib/settings/store";
import { BUNDLED_FAMILIES, families } from "../style/bundled-themes";
import { createSchemeController } from "../style/scheme";
import { parseTheme } from "../style/themes";
import { PALETTES } from "../style/tokens";
import type { WorkbenchContext } from "./context";
import { createSelectTheme, familyLabel, themeCommands, themeItems } from "./theme";

afterEach(() => setCurrentLocale("en"));

function setup(answer: (onactive: (id: string) => void) => string | null) {
  setCurrentLocale("en");
  const root = document.createElement("div");
  const logs: [string, unknown][] = [];
  const controller = createSchemeController({ root, media: null, log: () => undefined });
  const writes: Record<string, unknown>[] = [];
  const settings = createSettingsStore({
    read: async () => writes.at(-1) ?? {},
    write: async (json) => void writes.push(structuredClone(json)),
  });
  const picks: { title: string; ids: string[]; active?: string }[] = [];
  const ctx = {
    quickPick: vi.fn(
      async (
        title: string,
        items: { id: string }[],
        active: string,
        onactive: (id: string) => void,
      ) => {
        picks.push({ title, ids: items.map((i) => i.id), active });
        return answer(onactive);
      },
    ),
    closePick: vi.fn(),
    pickOpen: () => false,
    say: vi.fn(),
    log: (name: string, fields: unknown) => void logs.push([name, fields]),
    settings: () => settings,
    editor: () => null,
    documents: { current: () => null },
  } as unknown as WorkbenchContext;
  const reload = vi.fn(async () => undefined);
  const run = createSelectTheme(ctx, () => controller, reload);
  return { root, controller, settings, writes, picks, logs, ctx, run, reload };
}

describe("name of a user's theme family", () => {
  const label = (name: string) => {
    const light = { ...BUNDLED_FAMILIES[0]!.variants.light!, name };
    return familyLabel({ id: "mine", user: true, variants: { light } } as Parameters<
      typeof familyLabel
    >[0]);
  };

  it("leaves out a final Light or Dark, with the spaces before it", () => {
    expect(label("Night Owl  Light")).toBe("Night Owl");
    expect(label("Night Owl dark")).toBe("Night Owl");
    expect(label("Daylight")).toBe("Daylight");
    expect(label("Light Owl")).toBe("Light Owl");
    expect(label(" dark")).toBe("mine");
  });

  it("is read quickly when it is very long (CR-001)", () => {
    const start = performance.now();
    label(`a${" ".repeat(100_000)}b`);
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe("Color Theme…", () => {
  it("lists the families, translated, the current one active; the user's marked", () => {
    const mine = parseTheme({ name: "Night Owl Dark", type: "dark", family: "owl" }, PALETTES);
    const env = setup(() => null);
    env.controller.setUserFamilies(families([mine], true));
    const items = themeItems(env.controller.families());
    expect(items.map((i) => i.label)).toEqual([
      "Semola Classic",
      "Semola",
      "GitHub Style",
      "Solarized Style",
      "Modern",
      "Gruvbox Style",
      "Night Owl",
    ]);
    expect(items.at(-1)!.description).toBe("your theme · dark only");
    expect(items[0]!.description).toBeUndefined();
    setCurrentLocale("it");
    expect(familyLabel(env.controller.families()[2]!)).toBe("Stile GitHub");
  });

  it("previews while moving, saves ui.theme on Enter", async () => {
    const env = setup((onactive) => {
      onactive("solarized-style");
      onactive("gruvbox-style");
      return "gruvbox-style";
    });
    await env.run();
    expect(env.reload).toHaveBeenCalled();
    expect(env.picks[0]).toMatchObject({ title: "Select Color Theme", active: "semola-classic" });
    expect(env.controller.current()).toMatchObject({
      family: "gruvbox-style",
      theme: "Gruvbox Style Light",
    });
    expect(env.writes.at(-1)).toEqual({ "ui.theme": "gruvbox-style" });
    expect(env.logs).toEqual([["theme.pick", { family: "gruvbox-style", outcome: "saved" }]]);
  });

  it("Esc restores the theme and saves nothing", async () => {
    const env = setup((onactive) => {
      onactive("modern");
      return null;
    });
    await env.run();
    expect(env.controller.current()).toMatchObject({ family: "semola-classic" });
    expect(env.root.style.getPropertyValue("--wb-editor-bg")).toBe(PALETTES.light.editorBg);
    expect(env.writes).toEqual([]);
    expect(env.logs).toEqual([["theme.pick", { family: "semola-classic", outcome: "cancelled" }]]);
  });

  it("says when the setting cannot be saved, keeping the theme for now", async () => {
    const env = setup(() => "modern");
    env.settings.update = () => Promise.reject(new Error("io"));
    await env.run();
    expect(env.controller.current().family).toBe("modern");
    expect(env.ctx.say).toHaveBeenCalledWith(
      "The color theme could not be saved in the settings",
      true,
    );
    expect(env.logs).toEqual([["theme.pick", { family: "modern", outcome: "failed" }]]);
  });

  it("is a command, not runnable while a pick is open", () => {
    const env = setup(() => null);
    const handlers = themeCommands(env.ctx, env.run);
    expect(Object.keys(handlers)).toEqual(["workbench.action.selectTheme"]);
    expect(handlers["workbench.action.selectTheme"]!.when?.()).toBe(true);
  });
});
