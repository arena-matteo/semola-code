import { afterEach, describe, expect, it, vi } from "vitest";
import { connectSettings } from "./app";
import { currentIssues, setCurrentIssues } from "./issues.svelte";
import { createSettingsStore } from "./store";

afterEach(() => setCurrentIssues([]));

const io = () => ({ read: vi.fn(async () => ({})), write: vi.fn(async () => undefined) });

describe("connectSettings", () => {
  it("applies each followed setting now and on every change", () => {
    const store = createSettingsStore(io());
    const scheme = { setSetting: vi.fn() };
    const locale = { setSetting: vi.fn() };
    connectSettings(store, { "ui.colorScheme": scheme, "ui.locale": locale }, vi.fn());
    expect(scheme.setSetting.mock.calls).toEqual([["system"]]);
    expect(locale.setSetting.mock.calls).toEqual([["system"]]);
    store.setLayer("user", { "ui.colorScheme": "dark", "ui.locale": "it" });
    store.setLayer("user", { "ui.colorScheme": "dark", "ui.locale": "it", other: 1 });
    expect(scheme.setSetting.mock.calls).toEqual([["system"], ["dark"]]);
    expect(locale.setSetting.mock.calls).toEqual([["system"], ["it"]]);
  });

  it("publishes the issues and logs each one once as a warning", () => {
    const store = createSettingsStore(io());
    const log = vi.fn();
    connectSettings(store, {}, log);
    store.setLayer("user", { "ui.locale": "fr", "log.level": 3 });
    store.setLayer("user", { "ui.locale": "fr" });
    store.setLayer("user", { "ui.locale": "fr", "log.level": 3 });
    expect(currentIssues().map((i) => i.key)).toEqual(["ui.locale", "log.level"]);
    expect(log.mock.calls).toEqual([
      [
        "settings.invalid",
        { layer: "user", setting: "ui.locale", value: "fr", reason: "enum", used: "system" },
        "warn",
      ],
      [
        "settings.invalid",
        { layer: "user", setting: "log.level", value: 3, reason: "type", used: "info" },
        "warn",
      ],
    ]);
  });

  it("publishes issues already present and stops on disconnect", () => {
    const store = createSettingsStore(io());
    store.setLayer("user", [1]);
    const follower = { setSetting: vi.fn() };
    const disconnect = connectSettings(store, { "ui.colorScheme": follower }, vi.fn());
    expect(currentIssues()).toEqual([{ layer: "user", key: "", value: [1], reason: "notObject" }]);
    disconnect();
    expect(currentIssues()).toEqual([]);
    store.setLayer("user", { "ui.colorScheme": "light" });
    expect(follower.setSetting.mock.calls).toEqual([["system"]]);
  });
});
