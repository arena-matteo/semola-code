import { afterEach, describe, expect, it, vi } from "vitest";
import { CATALOGS, LOCALES } from "../i18n/locales";
import { setCurrentLocale } from "../i18n/state.svelte";
import { buildRows, controlFor, filterRows, groupRows, parseInput } from "./form";
import { SCHEMA, SECTIONS, sectionTitle, type SettingSpec } from "./schema";
import { createSettingsStore } from "./store";

afterEach(() => setCurrentLocale("en"));

const spec = (over: Partial<SettingSpec>): SettingSpec => ({
  type: "string",
  default: "",
  scope: "window",
  title: "t",
  description: "d",
  ...over,
});

const storeWith = (user: unknown) => {
  const store = createSettingsStore({
    read: vi.fn(async () => ({})),
    write: vi.fn(async () => undefined),
  });
  store.setLayer("user", user);
  return store;
};

describe("schema labels", () => {
  it("has a title, a description and enum labels for every setting in every language", () => {
    for (const locale of LOCALES) {
      const catalog = CATALOGS[locale] as Record<string, string>;
      for (const [key, s] of Object.entries(SCHEMA.settings)) {
        for (const id of [s.title, s.description, ...Object.values(s.enumLabels ?? {})]) {
          expect(catalog[id], `${locale} ${key} ${id}`).toBeTruthy();
        }
      }
    }
  });
});

describe("controlFor", () => {
  it.each<[Partial<SettingSpec>, string]>([
    [{ type: "string", enum: ["a", "b"] }, "select"],
    [{ type: "integer", enum: [1, 2] }, "select"],
    [{ type: "boolean" }, "checkbox"],
    [{ type: "integer" }, "number"],
    [{ type: "number" }, "number"],
    [{ type: "string" }, "text"],
    [{ type: "array" }, "json"],
    [{ type: "object" }, "json"],
  ])("%j → %s", (over, control) => expect(controlFor(spec(over))).toBe(control));
});

describe("buildRows", () => {
  it("lists the settings in schema order with controls, labels and defaults", () => {
    const rows = buildRows(storeWith({}));
    expect(rows.map((r) => [r.key, r.control, r.title, r.value, r.modified])).toEqual([
      ["ui.colorScheme", "select", "Color scheme", "system", false],
      ["ui.theme", "text", "Color theme", "semola-classic", false],
      ["editor.syntaxPalette", "text", "Syntax color palette", "", false],
      ["window.titleBarStyle", "select", "Title bar", "custom", false],
      ["ui.locale", "select", "Interface language", "system", false],
      ["log.captureContent", "checkbox", "Record content in the log", true, false],
      ["log.level", "select", "Log level", "info", false],
      ["files.largeFileThresholdMB", "number", "Large file threshold (MB)", 20, false],
      ["files.maxFileSizeMB", "number", "Maximum file size (MB)", 256, false],
      ["zenity.prompt", "select", "Install zenity for the system's questions", "ask", false],
      ["languages.learning", "checkbox", "Learn from language corrections", true, false],
      ["files.associations", "json", "Language of files", {}, false],
      ["files.suggestSaveFormat", "checkbox", "Suggest the file extension", true, false],
      ["editor.autocomplete", "checkbox", "Suggest while typing", true, false],
      ["editor.learnedSuggestions", "checkbox", "Suggest learned words", true, false],
      ["convert.output", "select", "Convert: where the result goes", "replace", false],
      ["convert.base64Padding", "checkbox", "Convert: Base64 padding", true, false],
      ["convert.base64Strict", "checkbox", "Convert: strict Base64 decoding", false, false],
      [
        "files.watcherExclude",
        "json",
        "Folders not watched",
        [".git", "node_modules", "target"],
        false,
      ],
      ["workbench.reopenLastWorkspace", "checkbox", "Reopen the last project", true, false],
      ["explorer.showHiddenFiles", "checkbox", "Show hidden files", true, false],
      ["explorer.colorNames", "checkbox", "Color the names in the explorer", true, false],
      ["terminal.colorText", "checkbox", "Terminal: color the text", true, false],
      ["outline.followCursor", "checkbox", "Outline: follow cursor", true, false],
    ]);
    expect(rows[0]!.options).toEqual([
      { value: "system", label: "System" },
      { value: "light", label: "Light" },
      { value: "dark", label: "Dark" },
    ]);
    expect(rows[0]!.description).toBe("Color scheme: system, light or dark.");
  });

  it("marks user values as modified and attaches their issue", () => {
    const rows = buildRows(storeWith({ "ui.colorScheme": "dark", "log.level": "loud", other: 1 }));
    const scheme = rows.find((r) => r.key === "ui.colorScheme")!;
    const level = rows.find((r) => r.key === "log.level")!;
    expect([scheme.modified, scheme.userValue, scheme.value, scheme.issue]).toEqual([
      true,
      "dark",
      "dark",
      null,
    ]);
    expect([level.modified, level.userValue, level.value]).toEqual([true, "loud", "info"]);
    expect(level.issue).toMatchObject({ key: "log.level", reason: "enum", used: "info" });
    expect(rows.find((r) => r.key === "ui.locale")!.modified).toBe(false);
  });

  it("treats a user layer that is not an object as empty", () => {
    expect(buildRows(storeWith([1])).every((r) => !r.modified)).toBe(true);
  });

  it("uses the current language for labels", () => {
    setCurrentLocale("it");
    const rows = buildRows(storeWith({}));
    expect(rows[0]!.title).toBe("Schema dei colori");
    expect(rows[0]!.options.map((o) => o.label)).toEqual(["Sistema", "Chiaro", "Scuro"]);
  });
});

describe("filterRows", () => {
  const keys = (query: string) => filterRows(buildRows(storeWith({})), query).map((r) => r.key);

  it.each<[string, string[]]>([
    [
      "",
      [
        "ui.colorScheme",
        "ui.theme",
        "editor.syntaxPalette",
        "window.titleBarStyle",
        "ui.locale",
        "log.captureContent",
        "log.level",
        "files.largeFileThresholdMB",
        "files.maxFileSizeMB",
        "zenity.prompt",
        "languages.learning",
        "files.associations",
        "files.suggestSaveFormat",
        "editor.autocomplete",
        "editor.learnedSuggestions",
        "convert.output",
        "convert.base64Padding",
        "convert.base64Strict",
        "files.watcherExclude",
        "workbench.reopenLastWorkspace",
        "explorer.showHiddenFiles",
        "explorer.colorNames",
        "terminal.colorText",
        "outline.followCursor",
      ],
    ],
    [
      "   ",
      [
        "ui.colorScheme",
        "ui.theme",
        "editor.syntaxPalette",
        "window.titleBarStyle",
        "ui.locale",
        "log.captureContent",
        "log.level",
        "files.largeFileThresholdMB",
        "files.maxFileSizeMB",
        "zenity.prompt",
        "languages.learning",
        "files.associations",
        "files.suggestSaveFormat",
        "editor.autocomplete",
        "editor.learnedSuggestions",
        "convert.output",
        "convert.base64Padding",
        "convert.base64Strict",
        "files.watcherExclude",
        "workbench.reopenLastWorkspace",
        "explorer.showHiddenFiles",
        "explorer.colorNames",
        "terminal.colorText",
        "outline.followCursor",
      ],
    ],
    ["log", ["log.captureContent", "log.level"]],
    ["zenity", ["zenity.prompt"]],
    ["LOG LEVEL", ["log.level"]],
    ["ui.locale", ["ui.locale"]],
    ["dark", ["ui.colorScheme"]],
    ["errors only", ["log.level"]],
    ["next start", ["window.titleBarStyle", "log.captureContent", "log.level"]],
    ["nothing-matches", []],
  ])("%j → %j", (query, expected) => expect(keys(query)).toEqual(expected));

  it("matches Italian words in an Italian UI, and English words too", () => {
    setCurrentLocale("it");
    expect(keys("scuro")).toEqual(["ui.colorScheme"]);
    // "lingua" is also in "linguaggio" (languages.learning, files.associations,
    // files.suggestSaveFormat, the two of the autocomplete).
    expect(keys("lingua")).toEqual([
      "ui.locale",
      "languages.learning",
      "files.associations",
      "files.suggestSaveFormat",
      "editor.autocomplete",
      "editor.learnedSuggestions",
    ]);
    expect(keys("dark")).toEqual(["ui.colorScheme"]);
    expect(keys("interface language")).toEqual(["ui.locale"]);
  });
});

describe("parseInput", () => {
  it.each<[Partial<SettingSpec>, string, unknown]>([
    [{ type: "integer", minimum: 1, maximum: 16 }, "4", { ok: true, value: 4 }],
    [{ type: "integer", minimum: 1, maximum: 16 }, " 8 ", { ok: true, value: 8 }],
    [{ type: "integer", minimum: 1, maximum: 16 }, "0", { ok: false, reason: "minimum" }],
    [{ type: "integer", minimum: 1, maximum: 16 }, "17", { ok: false, reason: "maximum" }],
    [{ type: "integer" }, "2.5", { ok: false, reason: "type" }],
    [{ type: "integer" }, "", { ok: false, reason: "type" }],
    [{ type: "number" }, "abc", { ok: false, reason: "type" }],
    [{ type: "number" }, "13.5", { ok: true, value: 13.5 }],
    [{ type: "string", pattern: "^[a-z]+$" }, "abc", { ok: true, value: "abc" }],
    [{ type: "string", pattern: "^[a-z]+$" }, "ABC", { ok: false, reason: "pattern" }],
  ])("%j with %j → %j", (over, raw, expected) =>
    expect(parseInput(spec(over), raw)).toEqual(expected),
  );
});

// m1-settings-ui CR-001 (THINK r2 1): every setting in a section.
describe("sections", () => {
  it("every setting of the app has a known section, and every section a title in both languages", () => {
    for (const [key, item] of Object.entries(SCHEMA.settings))
      expect([key, SECTIONS.includes(item.section!)]).toEqual([key, true]);
    for (const section of SECTIONS)
      for (const locale of LOCALES) expect(CATALOGS[locale][sectionTitle(section)]).toBeTruthy();
  });

  it("groupRows keeps the sections' order and the rows' order, leaving out empty sections", () => {
    const groups = groupRows(buildRows(storeWith({})));
    expect(groups.map((g) => g.section)).toEqual([...SECTIONS]);
    expect(groups.flatMap((g) => g.rows).length).toBe(Object.keys(SCHEMA.settings).length);
    expect(groups[0]!.rows.map((r) => r.key)).toEqual([
      "ui.colorScheme",
      "ui.theme",
      "editor.syntaxPalette",
      "window.titleBarStyle",
    ]);
    expect(groups.find((g) => g.section === "files")!.rows.map((r) => r.key)).toEqual([
      "files.largeFileThresholdMB",
      "files.maxFileSizeMB",
      "files.suggestSaveFormat",
      "files.watcherExclude",
      "workbench.reopenLastWorkspace",
      "explorer.showHiddenFiles",
      "explorer.colorNames",
    ]);
    const searched = groupRows(filterRows(buildRows(storeWith({})), "log"));
    expect(searched.map((g) => g.section)).toEqual(["log"]);
  });

  it("a setting without a section counts as advanced", () => {
    const rows = buildRows(storeWith({}), { settings: { "x.y": spec({}) } });
    expect(groupRows(rows).map((g) => g.section)).toEqual(["advanced"]);
  });
});
