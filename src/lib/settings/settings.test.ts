import { describe, expect, it } from "vitest";
import { SCHEMA, defaults, type SettingsSchema } from "./schema";
import { mergeValue, resolveSettings, type Layers } from "./resolve";
import { validate } from "./validate";

// A test schema with the shapes and scopes the real settings do not use yet.
const TEST: SettingsSchema = {
  settings: {
    "ui.theme": {
      type: "string",
      enum: ["a", "b", "c"],
      default: "a",
      scope: "window",
      title: "t",
      description: "d",
    },
    "ui.app": {
      type: "boolean",
      default: false,
      scope: "application",
      title: "t",
      description: "d",
    },
    "editor.tabSize": {
      type: "integer",
      minimum: 1,
      maximum: 16,
      default: 4,
      scope: "language",
      title: "t",
      description: "d",
    },
    "editor.fontSize": {
      type: "number",
      minimum: 6,
      maximum: 100,
      default: 13,
      scope: "window",
      title: "t",
      description: "d",
    },
    "editor.rulers": {
      type: "array",
      default: [80],
      scope: "language",
      title: "t",
      description: "d",
    },
    "editor.font": {
      type: "string",
      pattern: "^[A-Za-z ]+$",
      default: "Mono",
      scope: "window",
      title: "t",
      description: "d",
    },
    "files.exclude": {
      type: "object",
      default: { "**/.git": true, "**/node_modules": true },
      scope: "window",
      title: "t",
      description: "d",
    },
  },
};

const resolve = (layers: Layers, language: string | null = null) =>
  resolveSettings(layers, language, TEST);

describe("schema.json", () => {
  it("holds the settings in use, each default valid against its own rules", () => {
    expect(Object.keys(SCHEMA.settings).sort()).toEqual([
      "convert.base64Padding",
      "convert.base64Strict",
      "convert.output",
      "editor.autocomplete",
      "editor.learnedSuggestions",
      "editor.syntaxPalette",
      "explorer.colorNames",
      "explorer.showHiddenFiles",
      "files.associations",
      "files.largeFileThresholdMB",
      "files.maxFileSizeMB",
      "files.suggestSaveFormat",
      "files.watcherExclude",
      "languages.learning",
      "log.captureContent",
      "log.level",
      "outline.followCursor",
      "terminal.colorText",
      "ui.colorScheme",
      "ui.locale",
      "ui.theme",
      "window.titleBarStyle",
      "workbench.reopenLastWorkspace",
      "zenity.prompt",
    ]);
    for (const [key, spec] of Object.entries(SCHEMA.settings)) {
      expect(validate(spec.default, spec), key).toBeNull();
      expect(["application", "window", "language"]).toContain(spec.scope);
      expect(spec.description).toBe(`settings.${key}`);
      expect(spec.title).toBe(`settings.${key}.title`);
      expect(Object.keys(spec.enumLabels ?? {})).toEqual((spec.enum ?? []).map(String));
      for (const [value, label] of Object.entries(spec.enumLabels ?? {}))
        expect(label).toBe(`settings.${key}.${value}`);
    }
    expect(defaults()).toEqual({
      "ui.colorScheme": "system",
      "ui.theme": "semola-classic",
      "editor.syntaxPalette": "",
      "window.titleBarStyle": "custom",
      "ui.locale": "system",
      "log.captureContent": true,
      "log.level": "info",
      "files.largeFileThresholdMB": 20,
      "files.maxFileSizeMB": 256,
      "editor.autocomplete": true,
      "editor.learnedSuggestions": true,
      "convert.output": "replace",
      "convert.base64Padding": true,
      "convert.base64Strict": false,
      "explorer.showHiddenFiles": true,
      "explorer.colorNames": true,
      "zenity.prompt": "ask",
      "languages.learning": true,
      "files.associations": {},
      "files.suggestSaveFormat": true,
      "files.watcherExclude": [".git", "node_modules", "target"],
      "terminal.colorText": true,
      "outline.followCursor": true,
      "workbench.reopenLastWorkspace": true,
    });
  });

  it("resolves the real settings from a user file", () => {
    const r = resolveSettings({ user: { "ui.locale": "it", "log.level": "loud", other: 1 } });
    expect(r.values).toEqual({
      "ui.colorScheme": "system",
      "ui.theme": "semola-classic",
      "editor.syntaxPalette": "",
      "window.titleBarStyle": "custom",
      "ui.locale": "it",
      "log.captureContent": true,
      "log.level": "info",
      "files.largeFileThresholdMB": 20,
      "files.maxFileSizeMB": 256,
      "editor.autocomplete": true,
      "editor.learnedSuggestions": true,
      "convert.output": "replace",
      "convert.base64Padding": true,
      "convert.base64Strict": false,
      "explorer.showHiddenFiles": true,
      "explorer.colorNames": true,
      "zenity.prompt": "ask",
      "languages.learning": true,
      "files.associations": {},
      "files.suggestSaveFormat": true,
      "files.watcherExclude": [".git", "node_modules", "target"],
      "terminal.colorText": true,
      "outline.followCursor": true,
      "workbench.reopenLastWorkspace": true,
    });
    expect(r.issues).toEqual([
      { layer: "user", key: "log.level", value: "loud", reason: "enum", used: "info" },
    ]);
  });
});

describe("validate", () => {
  const spec = TEST.settings;
  it.each([
    ["ui.theme", "b", null],
    ["ui.theme", "z", "enum"],
    ["ui.theme", 1, "type"],
    ["ui.app", true, null],
    ["ui.app", "true", "type"],
    ["editor.tabSize", 2, null],
    ["editor.tabSize", 2.5, "type"],
    ["editor.tabSize", 0, "minimum"],
    ["editor.tabSize", 17, "maximum"],
    ["editor.fontSize", 13.5, null],
    ["editor.fontSize", Number.NaN, "type"],
    ["editor.fontSize", "13", "type"],
    ["editor.rulers", [80, 120], null],
    ["editor.rulers", { 0: 80 }, "type"],
    ["editor.font", "Fira Code", null],
    ["editor.font", "Fira-Code", "pattern"],
    ["files.exclude", { a: true }, null],
    ["files.exclude", [1], "type"],
    ["files.exclude", null, "type"],
  ])("%s = %j → %s", (key, value, reason) => {
    expect(validate(value, spec[key]!)).toBe(reason);
  });
});

describe("precedence", () => {
  // Which layers set editor.tabSize (a language-scoped setting) and the value that wins.
  it.each<[string, Layers, string | null, number]>([
    ["default only", {}, "py", 4],
    ["user", { user: { "editor.tabSize": 2 } }, "py", 2],
    [
      "workspace over user",
      { user: { "editor.tabSize": 2 }, workspace: { "editor.tabSize": 3 } },
      "py",
      3,
    ],
    [
      "user [lang] over workspace",
      { user: { "[py]": { "editor.tabSize": 8 } }, workspace: { "editor.tabSize": 3 } },
      "py",
      8,
    ],
    [
      "workspace [lang] over user [lang]",
      { user: { "[py]": { "editor.tabSize": 8 } }, workspace: { "[py]": { "editor.tabSize": 6 } } },
      "py",
      6,
    ],
    [
      "[lang] of another language ignored",
      { user: { "editor.tabSize": 2, "[js]": { "editor.tabSize": 8 } } },
      "py",
      2,
    ],
    ["no language: blocks ignored", { user: { "[py]": { "editor.tabSize": 8 } } }, null, 4],
    [
      "invalid workspace falls back to user",
      { user: { "editor.tabSize": 2 }, workspace: { "editor.tabSize": 99 } },
      "py",
      2,
    ],
    ["invalid user falls back to default", { user: { "editor.tabSize": "two" } }, "py", 4],
    [
      "invalid [lang] falls back to workspace",
      { workspace: { "editor.tabSize": 3, "[py]": { "editor.tabSize": 0 } } },
      "py",
      3,
    ],
  ])("%s", (_name, layers, language, expected) => {
    expect(resolve(layers, language).values["editor.tabSize"]).toBe(expected);
  });
});

describe("merge rules", () => {
  it("merges objects key by key over the lower layers, deeply", () => {
    expect(mergeValue({ a: 1, n: { x: 1, y: 2 } }, { b: 2, n: { y: 3 } })).toEqual({
      a: 1,
      b: 2,
      n: { x: 1, y: 3 },
    });
    const r = resolve({
      user: { "files.exclude": { "**/dist": true } },
      workspace: { "files.exclude": { "**/node_modules": false } },
    });
    expect(r.values["files.exclude"]).toEqual({
      "**/.git": true,
      "**/node_modules": false,
      "**/dist": true,
    });
  });

  it("replaces arrays and primitives", () => {
    const r = resolve({
      user: { "editor.rulers": [100, 120] },
      workspace: { "editor.rulers": [] },
    });
    expect(r.values["editor.rulers"]).toEqual([]);
    expect(resolve({ user: { "editor.rulers": [100] } }).values["editor.rulers"]).toEqual([100]);
    expect(mergeValue({ a: 1 }, [1])).toEqual([1]);
    expect(mergeValue([1, 2], { a: 1 })).toEqual({ a: 1 });
  });

  it("never shares objects with the schema or the layers", () => {
    const user = { "files.exclude": { a: true } };
    const r = resolve({ user });
    (r.values["files.exclude"] as Record<string, boolean>).b = true;
    expect(user["files.exclude"]).toEqual({ a: true });
    expect(TEST.settings["files.exclude"]!.default).toEqual({
      "**/.git": true,
      "**/node_modules": true,
    });
  });
});

describe("issues", () => {
  it("records each invalid value with the value used instead", () => {
    const r = resolve({
      user: { "ui.theme": "z", "editor.fontSize": 3 },
      workspace: { "ui.theme": "b" },
    });
    expect(r.values["ui.theme"]).toBe("b");
    expect(r.issues).toEqual([
      { layer: "user", key: "ui.theme", value: "z", reason: "enum", used: "b" },
      { layer: "user", key: "editor.fontSize", value: 3, reason: "minimum", used: 13 },
    ]);
  });

  it("enforces scopes: application keys in the user layer only, language blocks for language keys", () => {
    const r = resolve(
      {
        user: { "[py]": { "ui.theme": "b", "editor.tabSize": 2 } },
        workspace: { "ui.app": true, "ui.theme": "c" },
      },
      "py",
    );
    expect(r.values).toMatchObject({ "ui.app": false, "ui.theme": "c", "editor.tabSize": 2 });
    expect(r.issues).toEqual([
      { layer: "workspace", key: "ui.app", value: true, reason: "scope", used: false },
      { layer: "user[py]", key: "ui.theme", value: "b", reason: "scope", used: "c" },
    ]);
  });

  it("checks every language block, applying only the active one", () => {
    const r = resolve(
      { user: { "[js]": { "editor.tabSize": 0 }, "[py]": { "editor.tabSize": 2 } } },
      "py",
    );
    expect(r.values["editor.tabSize"]).toBe(2);
    expect(r.issues).toEqual([
      { layer: "user[js]", key: "editor.tabSize", value: 0, reason: "minimum", used: 2 },
    ]);
  });

  it("ignores a layer or block that is not an object, with one issue", () => {
    for (const bad of [[1], "x", null, 3]) {
      const r = resolve({ user: bad, workspace: { "ui.theme": "b" } });
      expect(r.values["ui.theme"]).toBe("b");
      expect(r.issues).toEqual([{ layer: "user", key: "", value: bad, reason: "notObject" }]);
    }
    const r = resolve({ user: { "[py]": 4 } }, "py");
    expect(r.issues).toEqual([{ layer: "user[py]", key: "", value: 4, reason: "notObject" }]);
  });

  it("ignores unknown keys without an issue", () => {
    const r = resolve({ user: { "future.setting": 1, "[py]": { "future.x": 2 } } }, "py");
    expect(r.issues).toEqual([]);
    expect(r.values).toEqual(defaults(TEST));
  });
});
