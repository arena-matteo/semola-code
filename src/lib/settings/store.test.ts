import { describe, expect, it, vi } from "vitest";
import type { SettingsSchema } from "./schema";
import { SettingsWriteError, createSettingsStore, deepEqual, type SettingsIo } from "./store";

const TEST: SettingsSchema = {
  settings: {
    "ui.theme": {
      type: "string",
      enum: ["a", "b"],
      default: "a",
      scope: "window",
      title: "t",
      description: "d",
    },
    "editor.tabSize": {
      type: "integer",
      minimum: 1,
      default: 4,
      scope: "language",
      title: "t",
      description: "d",
    },
    "files.exclude": {
      type: "object",
      default: { x: true },
      scope: "window",
      title: "t",
      description: "d",
    },
  },
};

/** An in-memory settings.json; `file` is what read returns, `writes` what was written. */
function fakeIo(file: unknown = {}) {
  const io = {
    file,
    writes: [] as Record<string, unknown>[],
    read: vi.fn(async () => structuredClone(io.file)),
    write: vi.fn(async (json: Record<string, unknown>) => {
      io.writes.push(json);
      io.file = structuredClone(json);
    }),
  };
  return io satisfies SettingsIo & object;
}

describe("deepEqual", () => {
  it.each([
    [1, 1, true],
    [Number.NaN, Number.NaN, true],
    ["a", "b", false],
    [[1, [2]], [1, [2]], true],
    [[1], [1, 2], false],
    [{ a: { b: 1 } }, { a: { b: 1 } }, true],
    [{ a: 1 }, { b: 1 }, false],
    [{ a: undefined }, {}, false],
    [[1], { 0: 1 }, false],
    [null, {}, false],
  ])("%j vs %j → %s", (a, b, equal) => expect(deepEqual(a, b)).toBe(equal));
});

describe("settings store", () => {
  it("starts with the defaults and loads the user layer", async () => {
    const store = createSettingsStore(fakeIo({ "ui.theme": "b" }), TEST);
    expect(store.get("ui.theme")).toBe("a");
    await store.load();
    expect(store.get("ui.theme")).toBe("b");
    expect(store.values()).toEqual({
      "ui.theme": "b",
      "editor.tabSize": 4,
      "files.exclude": { x: true },
    });
  });

  it("fires change events only for values that really change", () => {
    const store = createSettingsStore(fakeIo(), TEST);
    const theme = vi.fn();
    const any = vi.fn();
    store.onChange("ui.theme", theme);
    store.onChange("*", any);
    store.setLayer("user", { "ui.theme": "b" });
    store.setLayer("user", { "ui.theme": "b", unknown: 1 });
    store.setLayer("workspace", { "ui.theme": "b" });
    store.setLayer("user", { "files.exclude": { x: true } });
    expect(theme.mock.calls).toEqual([["b", "ui.theme"]]);
    expect(any.mock.calls).toEqual([["b", "ui.theme"]]);
    store.setLayer("workspace", { "files.exclude": { y: true } });
    expect(any.mock.calls.at(-1)).toEqual([{ x: true, y: true }, "files.exclude"]);
  });

  it("fires on a language change only for language-specific values", () => {
    const store = createSettingsStore(fakeIo(), TEST);
    store.setLayer("user", { "[py]": { "editor.tabSize": 2 } });
    const tab = vi.fn();
    store.onChange("editor.tabSize", tab);
    store.setLanguage("js");
    store.setLanguage("py");
    store.setLanguage("py");
    store.setLanguage(null);
    expect(tab.mock.calls).toEqual([
      [2, "editor.tabSize"],
      [4, "editor.tabSize"],
    ]);
  });

  it("stops calling a listener after unsubscribe", () => {
    const store = createSettingsStore(fakeIo(), TEST);
    const listener = vi.fn();
    const off = store.onChange("ui.theme", listener);
    off();
    store.setLayer("user", { "ui.theme": "b" });
    expect(listener).not.toHaveBeenCalled();
  });

  it("reports issues and tells issue listeners when they change", () => {
    const store = createSettingsStore(fakeIo(), TEST);
    const onIssues = vi.fn();
    store.onIssues(onIssues);
    store.setLayer("user", { "ui.theme": "z" });
    store.setLayer("user", { "ui.theme": "z" });
    expect(store.issues()).toEqual([
      { layer: "user", key: "ui.theme", value: "z", reason: "enum", used: "a" },
    ]);
    store.setLayer("user", {});
    expect(onIssues.mock.calls).toEqual([
      [[{ layer: "user", key: "ui.theme", value: "z", reason: "enum", used: "a" }]],
      [[]],
    ]);
  });

  it("does not share objects with the layers it was given", () => {
    const store = createSettingsStore(fakeIo(), TEST);
    const user = { "files.exclude": { a: true } };
    store.setLayer("user", user);
    user["files.exclude"].a = false;
    expect(store.get("files.exclude")).toEqual({ x: true, a: true });
  });

  it("keeps the layer and rethrows when loading fails", async () => {
    const io = fakeIo();
    io.read.mockRejectedValueOnce(new Error("bad json"));
    const store = createSettingsStore(io, TEST);
    store.setLayer("user", { "ui.theme": "b" });
    await expect(store.load()).rejects.toThrow("bad json");
    expect(store.get("ui.theme")).toBe("b");
  });

  describe("update", () => {
    it("writes the key and keeps every other key, including unknown ones", async () => {
      const io = fakeIo({ "ui.theme": "a", other: [1], "[py]": { "editor.tabSize": 2 } });
      const store = createSettingsStore(io, TEST);
      await store.load();
      await store.update("ui.theme", "b");
      expect(io.writes).toEqual([{ "ui.theme": "b", other: [1], "[py]": { "editor.tabSize": 2 } }]);
      expect(store.get("ui.theme")).toBe("b");
    });

    it("re-reads the file, so changes made outside the app are kept", async () => {
      const io = fakeIo({});
      const store = createSettingsStore(io, TEST);
      await store.load();
      io.file = { added: true };
      await store.update("ui.theme", "b");
      expect(io.writes).toEqual([{ added: true, "ui.theme": "b" }]);
    });

    it.each([[[1]], ["text"], [null], [3]])(
      "never writes over a file holding %j",
      async (content) => {
        const io = fakeIo(content);
        const store = createSettingsStore(io, TEST);
        const error = await store.update("ui.theme", "b").catch((e: unknown) => e);
        expect(error).toBeInstanceOf(SettingsWriteError);
        expect((error as SettingsWriteError).reason).toBe("notObject");
        expect(io.write).not.toHaveBeenCalled();
        expect(store.get("ui.theme")).toBe("b");
      },
    );

    it("never writes when the file cannot be read, and reports write failures", async () => {
      const io = fakeIo({});
      const store = createSettingsStore(io, TEST);
      io.read.mockRejectedValueOnce(new Error("invalid JSON"));
      await expect(store.update("ui.theme", "b")).rejects.toMatchObject({ reason: "io" });
      expect(io.write).not.toHaveBeenCalled();
      io.write.mockRejectedValueOnce(new Error("disk full"));
      await expect(store.update("ui.theme", "b")).rejects.toMatchObject({ reason: "io" });
      expect(store.get("ui.theme")).toBe("b");
    });

    it("refuses an invalid value without changing anything", async () => {
      const io = fakeIo({});
      const store = createSettingsStore(io, TEST);
      await expect(store.update("ui.theme", "z")).rejects.toMatchObject({ reason: "invalid" });
      expect(io.read).not.toHaveBeenCalled();
      expect(store.get("ui.theme")).toBe("a");
    });

    it("fires one change event", async () => {
      const store = createSettingsStore(fakeIo({}), TEST);
      const listener = vi.fn();
      store.onChange("ui.theme", listener);
      await store.update("ui.theme", "b");
      expect(listener.mock.calls).toEqual([["b", "ui.theme"]]);
    });
  });

  describe("reset", () => {
    it("removes the key from settings.json, keeping every other key, and fires one change event", async () => {
      const io = fakeIo({ "ui.theme": "b", other: [1] });
      const store = createSettingsStore(io, TEST);
      await store.load();
      const listener = vi.fn();
      store.onChange("ui.theme", listener);
      await store.reset("ui.theme");
      expect(io.writes).toEqual([{ other: [1] }]);
      expect(store.get("ui.theme")).toBe("a");
      expect(store.layer("user")).toEqual({ other: [1] });
      expect(listener.mock.calls).toEqual([["a", "ui.theme"]]);
    });

    it("also removes an invalid value, and works when the key is absent", async () => {
      const io = fakeIo({ "ui.theme": "z" });
      const store = createSettingsStore(io, TEST);
      await store.load();
      expect(store.issues()).toHaveLength(1);
      await store.reset("ui.theme");
      expect(store.issues()).toEqual([]);
      await store.reset("ui.theme");
      expect(io.writes).toEqual([{}, {}]);
    });

    it("never writes over a file that is not a JSON object or cannot be read", async () => {
      const io = fakeIo([1]);
      const store = createSettingsStore(io, TEST);
      store.setLayer("user", { "ui.theme": "b" });
      await expect(store.reset("ui.theme")).rejects.toMatchObject({ reason: "notObject" });
      io.read.mockRejectedValueOnce(new Error("bad json"));
      await expect(store.reset("ui.theme")).rejects.toMatchObject({ reason: "io" });
      expect(io.write).not.toHaveBeenCalled();
      expect(store.get("ui.theme")).toBe("a");
    });
  });

  it("returns copies of its layers", async () => {
    const store = createSettingsStore(fakeIo({ "files.exclude": { a: true } }), TEST);
    expect(store.layer("user")).toBeUndefined();
    await store.load();
    const copy = store.layer("user") as Record<string, Record<string, boolean>>;
    copy["files.exclude"]!.a = false;
    expect(store.layer("user")).toEqual({ "files.exclude": { a: true } });
  });

  it("tells layer listeners about every layer change, even when no value changes", async () => {
    const store = createSettingsStore(fakeIo({}), TEST);
    const listener = vi.fn();
    const stop = store.onLayers(listener);
    store.setLayer("user", { "ui.theme": "a" });
    store.setLayer("user", {});
    store.setLanguage("md");
    expect(listener).toHaveBeenCalledTimes(3);
    stop();
    store.setLayer("user", { "ui.theme": "b" });
    expect(listener).toHaveBeenCalledTimes(3);
  });
});

describe("getFor (m1-autocomplete-basic)", () => {
  it("gives a language its own values, after every change and without changing the store", () => {
    const store = createSettingsStore({ read: async () => ({}), write: async () => undefined });
    const key = "editor.autocomplete";
    expect(store.getFor(key, "python")).toBe(true);
    store.setLayer("user", { [key]: false, "[python]": { [key]: true } });
    expect(store.getFor(key, "python")).toBe(true);
    expect(store.getFor(key, "sql")).toBe(false);
    expect(store.get(key)).toBe(false);
    store.setLayer("workspace", { "[python]": { [key]: false } });
    expect(store.getFor(key, "python")).toBe(false);
  });
});
