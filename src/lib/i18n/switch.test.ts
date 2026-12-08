import { afterEach, describe, expect, it } from "vitest";
import type { Settings } from "../ipc/types";
import { connectSettings, setActiveSettingsStore } from "../settings/app";
import { createSettingsStore } from "../settings/store";
import { createLocaleController, getLocale, activeLocaleController } from "./index";
import { setCurrentLocale } from "./state.svelte";
import { otherLocale, switchLocale } from "./switch";

afterEach(() => {
  activeLocaleController()?.dispose();
  setCurrentLocale("en");
});

function fakeSettings(initial: unknown, failWrite = false) {
  const writes: Settings[] = [];
  return {
    writes,
    deps: createSettingsStore({
      read: async () => initial,
      write: async (json: Settings) => {
        if (failWrite)
          throw {
            code: "PermissionDenied",
            message: "permission denied",
            path: "/d/settings.json",
          };
        writes.push(json);
      },
    }),
  };
}

describe("switchLocale", () => {
  it("alternates between English and Italian", () => {
    expect(otherLocale("en")).toBe("it");
    expect(otherLocale("it")).toBe("en");
  });

  it("switches live and writes ui.locale, keeping every other key", async () => {
    const { writes, deps } = fakeSettings({ "ui.colorScheme": "dark", "editor.x": [1, { a: 2 }] });
    expect(await switchLocale(deps)).toBeNull();
    expect(getLocale()).toBe("it");
    expect(writes).toEqual([
      { "ui.colorScheme": "dark", "editor.x": [1, { a: 2 }], "ui.locale": "it" },
    ]);
  });

  it("goes through the app's controller, so the choice becomes a setting", async () => {
    const logs: unknown[] = [];
    const controller = createLocaleController({
      root: document.createElement("html"),
      target: null,
      languages: () => ["it-IT"],
      log: (_name, fields) => logs.push(fields),
    });
    const { writes, deps } = fakeSettings({});
    expect(await switchLocale(deps)).toBeNull();
    expect(controller.current()).toEqual({ locale: "en", source: "setting" });
    expect(writes).toEqual([{ "ui.locale": "en" }]);
    expect(logs.at(-1)).toEqual({ locale: "en", source: "setting" });
  });

  it("keeps the new language for the session and reports a failed write", async () => {
    const { deps } = fakeSettings({ a: 1 }, true);
    const error = await switchLocale(deps);
    expect(getLocale()).toBe("it");
    expect(error).toBe(
      "Impossibile salvare l'impostazione della lingua: PermissionDenied: permission denied (/d/settings.json)",
    );
  });

  it("never overwrites a settings file that is not a JSON object", async () => {
    for (const bad of [[1, 2], "text", null]) {
      setCurrentLocale("en");
      const { writes, deps } = fakeSettings(bad);
      expect(await switchLocale(deps)).toBe(
        "Impossibile salvare l'impostazione della lingua: settings.json non contiene un oggetto JSON",
      );
      expect(writes).toEqual([]);
    }
  });

  it("does not write when reading fails", async () => {
    const writes: Settings[] = [];
    const error = await switchLocale(
      createSettingsStore({
        read: async () => {
          throw { code: "Io", message: "invalid JSON: x", path: "/d/settings.json" };
        },
        write: async (json) => void writes.push(json),
      }),
    );
    expect(writes).toEqual([]);
    expect(error).toContain("Io: invalid JSON: x");
  });

  it("saves through the app's settings store, whose change event reaches the controller", async () => {
    const controller = createLocaleController({
      root: document.createElement("html"),
      target: null,
      languages: () => ["en-US"],
      log: () => undefined,
    });
    const { writes, deps: store } = fakeSettings({ "ui.colorScheme": "dark" });
    const disconnect = connectSettings(store, { "ui.locale": controller }, () => undefined);
    setActiveSettingsStore(store);
    try {
      expect(await switchLocale()).toBeNull();
      expect(store.get("ui.locale")).toBe("it");
      expect(controller.current()).toEqual({ locale: "it", source: "setting" });
      expect(writes).toEqual([{ "ui.colorScheme": "dark", "ui.locale": "it" }]);
    } finally {
      setActiveSettingsStore(null);
      disconnect();
    }
  });
});
