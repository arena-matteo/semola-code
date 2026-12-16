// The settings editor (m1-settings-ui) with a fake settings.json: rows from the schema, search,
// changes saved at once (what is written to the file), invalid input, reset, write errors.
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import SettingsView from "./SettingsView.svelte";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import { SCHEMA, SECTIONS, type SettingsSchema } from "../lib/settings/schema";
import { createSettingsStore, type SettingsStore } from "../lib/settings/store";

/** The app's four settings plus one of each other control, with i18n keys that do not exist. */
const TEST: SettingsSchema = {
  settings: {
    ...SCHEMA.settings,
    "editor.tabSize": {
      type: "integer",
      minimum: 1,
      maximum: 16,
      default: 4,
      scope: "language",
      title: "Tab size",
      description: "Spaces per tab.",
    },
    "editor.fontFamily": {
      type: "string",
      pattern: "^[A-Za-z ]+$",
      default: "Mono",
      scope: "window",
      title: "Font family",
      description: "Font of the editor.",
    },
    "files.exclude": {
      type: "object",
      default: {},
      scope: "window",
      title: "Excluded files",
      description: "Glob patterns.",
    },
  },
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let file: unknown;
let writes: unknown[];
let store: SettingsStore;
let read: Mock<() => Promise<unknown>>;
let write: Mock<(json: Record<string, unknown>) => Promise<void>>;
let opened: number;

async function render(initial: unknown = {}, canOpenFile = true) {
  file = initial;
  writes = [];
  opened = 0;
  read = vi.fn(async () => structuredClone(file));
  write = vi.fn(async (json: unknown) => {
    writes.push(structuredClone(json));
    file = structuredClone(json);
  });
  store = createSettingsStore({ read, write }, TEST);
  await store.load();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(SettingsView, {
    target,
    props: { store, schema: TEST, canOpenFile, onopenfile: () => opened++ },
  });
  flushSync();
}

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target?.remove();
  setCurrentLocale("en");
});

const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const row = (key: string) => target.querySelector<HTMLElement>(`[data-key="${key}"]`);
const control = <T extends HTMLElement>(key: string) =>
  document.getElementById(`setting-control-${key}`) as T;
const keys = () =>
  [...target.querySelectorAll<HTMLElement>("[data-key]")].map((r) => r.dataset.key);
const search = () => target.querySelector<HTMLInputElement>("input[type=search]")!;
const count = () => target.querySelector('[role="status"]')!.textContent!.trim();

function type(input: HTMLInputElement, text: string) {
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

/** Opens a drop-down (m1-title-bar, THINK 12) and clicks the option with `value`. */
function choose(dropdown: HTMLButtonElement, value: string) {
  dropdown.click();
  flushSync();
  document.querySelector<HTMLElement>(`[role="option"][data-value="${value}"]`)!.click();
  flushSync();
}
const optionLabels = (dropdown: HTMLButtonElement) => {
  dropdown.click();
  flushSync();
  const labels = [...document.querySelectorAll('[role="option"]')].map((o) =>
    o.textContent!.trim(),
  );
  dropdown.click();
  flushSync();
  return labels;
};

describe("settings editor", () => {
  it("lists every setting with its translated title, description, key and control", async () => {
    await render();
    // In sections (m1-settings-ui CR-001): the sections' order, each in contribution order.
    const bySection = (key: string) => SECTIONS.indexOf(TEST.settings[key]!.section ?? "advanced");
    expect(keys()).toEqual(Object.keys(TEST.settings).sort((x, y) => bySection(x) - bySection(y)));
    expect(count()).toBe("20 of 20 settings");
    expect(document.activeElement).toBe(search());
    const scheme = row("ui.colorScheme")!;
    expect(scheme.querySelector("label")!.textContent).toBe("Color scheme");
    expect(scheme.querySelector("label")!.htmlFor).toBe("setting-control-ui.colorScheme");
    expect(scheme.querySelector("code")!.textContent).toBe("ui.colorScheme");
    const select = control<HTMLButtonElement>("ui.colorScheme");
    expect(select.getAttribute("role")).toBe("combobox");
    expect(optionLabels(select)).toEqual(["System", "Light", "Dark"]);
    expect(select.dataset.value).toBe("system");
    expect(document.getElementById(select.getAttribute("aria-describedby")!)!.textContent).toBe(
      "Color scheme: system, light or dark.",
    );
    expect(control<HTMLInputElement>("log.captureContent").type).toBe("checkbox");
    expect(control<HTMLInputElement>("log.captureContent").checked).toBe(true);
    expect(control<HTMLInputElement>("editor.tabSize").value).toBe("4");
    expect(row("editor.tabSize")!.textContent).toContain("Default: 4");
    expect(control("files.exclude").textContent!.trim()).toBe("Edit in settings.json");
    expect(target.querySelector(".modified")).toBeNull();
    expect(target.querySelector(".reset")).toBeNull();
  });

  it("filters by key, title, description and value labels, and says when nothing matches", async () => {
    await render();
    type(search(), "log");
    flushSync();
    expect(keys()).toEqual(["log.captureContent", "log.level"]);
    expect(count()).toBe("2 of 20 settings");
    type(search(), "dark");
    flushSync();
    expect(keys()).toEqual(["ui.colorScheme"]);
    type(search(), " nothing here ");
    flushSync();
    expect(keys()).toEqual([]);
    expect(count()).toBe("No settings match “nothing here”.");
    type(search(), "");
    flushSync();
    expect(keys()).toHaveLength(20);
  });

  it("saves a choice at once, keeping the other keys of settings.json, and marks it modified", async () => {
    await render({ "editor.wordWrap": "on" });
    choose(control<HTMLButtonElement>("ui.colorScheme"), "dark");
    await settle();
    expect(writes).toEqual([{ "editor.wordWrap": "on", "ui.colorScheme": "dark" }]);
    expect(store.get("ui.colorScheme")).toBe("dark");
    expect(row("ui.colorScheme")!.dataset.modified).toBe("true");
    expect(row("ui.colorScheme")!.querySelector(".modified")!.textContent).toBe("Modified");
    control<HTMLInputElement>("log.captureContent").click();
    await settle();
    expect(writes.at(-1)).toEqual({
      "editor.wordWrap": "on",
      "ui.colorScheme": "dark",
      "log.captureContent": false,
    });
  });

  it("saves a valid number or text, and never writes an invalid one", async () => {
    await render();
    const size = control<HTMLInputElement>("editor.tabSize");
    type(size, "40");
    await settle();
    expect(writes).toEqual([]);
    const alert = row("editor.tabSize")!.querySelector('[role="alert"]')!;
    expect(alert.textContent).toBe("Not saved: above the maximum.");
    expect(size.getAttribute("aria-invalid")).toBe("true");
    type(size, "abc");
    await settle();
    expect(row("editor.tabSize")!.textContent).toContain("Not saved: wrong type.");
    type(size, " 2 ");
    await settle();
    expect(writes).toEqual([{ "editor.tabSize": 2 }]);
    expect(row("editor.tabSize")!.querySelector('[role="alert"]')).toBeNull();
    type(control<HTMLInputElement>("editor.fontFamily"), "Fira-Code");
    await settle();
    expect(row("editor.fontFamily")!.textContent).toContain("Not saved: wrong format.");
    type(control<HTMLInputElement>("editor.fontFamily"), "Fira Code");
    await settle();
    expect(writes.at(-1)).toEqual({ "editor.tabSize": 2, "editor.fontFamily": "Fira Code" });
  });

  it("resets to the default by removing the key, even when the value equals the default", async () => {
    await render({ "ui.colorScheme": "system", "ui.locale": "it", other: 1 });
    setCurrentLocale("en");
    expect(row("ui.colorScheme")!.dataset.modified).toBe("true");
    const reset = row("ui.colorScheme")!.querySelector<HTMLButtonElement>(".reset")!;
    expect(reset.getAttribute("aria-label")).toBe("Reset “Color scheme” to its default");
    reset.click();
    await settle();
    expect(writes).toEqual([{ "ui.locale": "it", other: 1 }]);
    expect(row("ui.colorScheme")!.dataset.modified).toBe("false");
    expect(row("ui.colorScheme")!.querySelector(".reset")).toBeNull();
  });

  it("shows the issue of an invalid value, and reset clears it", async () => {
    await render({ "log.level": "loud" });
    const level = row("log.level")!;
    expect(level.textContent).toContain(
      'log.level = "loud" (user): not an allowed value; using "info"',
    );
    level.querySelector<HTMLButtonElement>(".reset")!.click();
    await settle();
    expect(row("log.level")!.querySelector(".issue")).toBeNull();
    expect(writes).toEqual([{}]);
  });

  it("shows why a change was not saved: unreadable file, not an object, write failure", async () => {
    await render();
    read.mockRejectedValueOnce(new Error("bad json"));
    choose(control<HTMLButtonElement>("ui.colorScheme"), "dark");
    await settle();
    expect(row("ui.colorScheme")!.querySelector('[role="alert"]')!.textContent).toBe(
      "Could not save settings.json.",
    );
    file = [1];
    choose(control<HTMLButtonElement>("log.level"), "debug");
    await settle();
    expect(row("log.level")!.textContent).toContain(
      "Not saved: settings.json does not hold a JSON object.",
    );
    file = {};
    write.mockRejectedValueOnce(new Error("disk full"));
    control<HTMLInputElement>("log.captureContent").click();
    await settle();
    expect(row("log.captureContent")!.textContent).toContain("Could not save settings.json.");
    expect(writes).toEqual([]);
    // A later successful change clears the row's message.
    choose(control<HTMLButtonElement>("ui.colorScheme"), "light");
    await settle();
    expect(row("ui.colorScheme")!.querySelector('[role="alert"]')).toBeNull();
    expect(writes).toEqual([{ "ui.colorScheme": "light" }]);
  });

  it("opens settings.json from the header and from settings without a control", async () => {
    await render();
    target.querySelector<HTMLButtonElement>("button.file")!.click();
    control<HTMLButtonElement>("files.exclude").click();
    expect(opened).toBe(2);
    unmount(app!);
    target.remove();
    await render({}, false);
    expect(target.querySelector<HTMLButtonElement>("button.file")!.disabled).toBe(true);
    expect(control<HTMLButtonElement>("files.exclude").disabled).toBe(true);
  });

  it("follows hand edits of settings.json and the language live", async () => {
    await render();
    store.setLayer("user", { "ui.colorScheme": "light" });
    flushSync();
    expect(control<HTMLButtonElement>("ui.colorScheme").dataset.value).toBe("light");
    expect(row("ui.colorScheme")!.dataset.modified).toBe("true");
    setCurrentLocale("it");
    flushSync();
    expect(row("ui.colorScheme")!.querySelector("label")!.textContent).toBe("Schema dei colori");
    expect(count()).toBe("20 di 20 impostazioni");
    type(search(), "scuro");
    flushSync();
    expect(keys()).toEqual(["ui.colorScheme"]);
  });
});

// m1-settings-ui CR-001 (THINK r2 2-3): a side index and collapsible sections.
describe("sections", () => {
  const index = () =>
    [...target.querySelectorAll<HTMLButtonElement>(".index button")].map((b) => [
      b.dataset.index,
      b.querySelector(".n")!.textContent,
      b.disabled,
    ]);
  const toggle = (section: string) =>
    target.querySelector<HTMLButtonElement>(`[data-section="${section}"] .toggle`)!;
  const indexButton = (section: string) =>
    target.querySelector<HTMLButtonElement>(`.index [data-index="${section}"]`)!;

  it("an index of the sections with their counts; the section headings name them", async () => {
    await render();
    expect(index()).toEqual([
      ["appearance", "4", false],
      ["editor", "4", false],
      ["files", "5", false],
      ["language", "1", false],
      ["log", "2", false],
      // zenity.prompt, and the test schema's settings without a section.
      ["advanced", String(Object.keys(TEST.settings).length - 16), false],
    ]);
    expect(target.querySelector(".index")!.getAttribute("aria-label")).toBe("Sections");
    expect(toggle("appearance").textContent).toContain("Appearance");
    expect(toggle("files").textContent).toContain("Files and explorer");
    expect(row("ui.colorScheme")!.closest("[data-section]")!.getAttribute("data-section")).toBe(
      "appearance",
    );
    indexButton("log").click();
    flushSync();
    await Promise.resolve();
    expect(indexButton("log").getAttribute("aria-current")).toBe("true");
  });

  it("a section closes and opens; closed it stays closed while the app runs; the index opens it", async () => {
    await render();
    toggle("appearance").click();
    flushSync();
    expect(toggle("appearance").getAttribute("aria-expanded")).toBe("false");
    expect(row("ui.colorScheme")).toBeNull();
    expect(count()).toBe("20 of 20 settings");
    if (app) unmount(app);
    app = null;
    target.remove();
    await render();
    expect(toggle("appearance").getAttribute("aria-expanded")).toBe("false");
    indexButton("appearance").click();
    flushSync();
    expect(toggle("appearance").getAttribute("aria-expanded")).toBe("true");
    expect(row("ui.colorScheme")).not.toBeNull();
  });

  it("searching shows the matching sections open and hides the others; clearing restores", async () => {
    await render();
    toggle("log").click();
    flushSync();
    type(search(), "log");
    flushSync();
    expect(
      [...target.querySelectorAll("[data-section]")].map((s) => s.getAttribute("data-section")),
    ).toEqual(["log"]);
    expect(toggle("log").getAttribute("aria-expanded")).toBe("true");
    expect(keys()).toEqual(["log.captureContent", "log.level"]);
    expect(index().find(([s]) => s === "log")).toEqual(["log", "2", false]);
    expect(index().find(([s]) => s === "appearance")).toEqual(["appearance", "0", true]);
    type(search(), "");
    flushSync();
    expect(toggle("log").getAttribute("aria-expanded")).toBe("false");
    toggle("log").click();
    flushSync();
  });

  it("is translated", async () => {
    await render();
    setCurrentLocale("it");
    flushSync();
    expect(toggle("files").textContent).toContain("File ed esploratore");
    expect(toggle("log").textContent).toContain("Registro attività");
    expect(target.querySelector(".index")!.getAttribute("aria-label")).toBe("Sezioni");
  });

  // CR-001 r3 (THINK r3 7): the header stays while the settings scroll.
  it("the header with the search is outside the scrolling area, which holds the index and the sections", async () => {
    await render();
    const header = target.querySelector(".settings > header")!;
    const scroller = target.querySelector<HTMLElement>(".settings > .layout")!;
    expect(header.contains(search())).toBe(true);
    expect(scroller.contains(search())).toBe(false);
    expect(scroller.querySelector(".index")).not.toBeNull();
    expect(scroller.querySelector("#settings-rows")).not.toBeNull();
    expect(target.querySelector(".settings > .count")).not.toBeNull();
  });
});
