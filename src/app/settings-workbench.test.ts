// The Settings tab inside the mounted workbench (m1-settings-ui) with a fake backend: the gear and
// Ctrl/Cmd+, open it next to the document, a change writes settings.json, "Open settings.json"
// creates the file when missing and opens it in the editor, and saving it reloads the settings.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { realSettingsIo } from "../lib/settings/app";
import { createSettingsStore, type SettingsStore } from "../lib/settings/store";
import type { AppInfo, ReadResult } from "../lib/ipc/types";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import { BUNDLED_FAMILIES } from "./style/bundled-themes";
import { createSchemeController, setActiveThemeController } from "./style/scheme";

beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

const DATA = "/opt/semola/data";
const SETTINGS = `${DATA}/settings.json`;
const info: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: DATA,
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
/** settings.json on the fake disk (null: missing). */
let disk: string | null;
let calls: [string, Record<string, unknown>][];
let docs: DocumentsStore;
let settings: SettingsStore;

const asRead = (text: string): ReadResult => ({
  text,
  encoding: "UTF-8",
  hadBom: false,
  eol: "lf",
  isBinary: false,
  hadErrors: false,
  mixedEol: false,
  size: text.length,
});

async function render(initial: string | null = null, mac = false) {
  disk = initial;
  calls = [];
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log") return null;
    // File watching (m1-file-watching) is checked in explorer-workbench.test.ts.
    if (cmd === "set_watched") return { roots: 0, files: 0, ignored: 0, polled: 0 };
    // Asked once by the workbench at start (m1-log-access).
    if (cmd === "get_log_info")
      return {
        folder: "/opt/semola/data/logs",
        file: "/opt/semola/data/logs/semola-1.log",
        level: "info",
        captureContent: false,
      };
    calls.push([cmd, args]);
    switch (cmd) {
      case "read_settings":
        return disk === null ? {} : JSON.parse(disk);
      case "write_settings":
        disk = `${JSON.stringify(args.json, null, 2)}\n`;
        return null;
      case "read_file":
        if (args.path !== SETTINGS) throw new Error(`unexpected path ${String(args.path)}`);
        return disk === null
          ? Promise.reject({ code: "NotFound", message: "missing" })
          : asRead(disk);
      case "write_file":
        disk = String(args.text);
        return { size: disk.length, mtime: 1 };
      case "set_dirty":
        return null;
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  });
  docs = createDocumentsStore();
  settings = createSettingsStore(realSettingsIo);
  await settings.load();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: () => undefined,
      mac,
      documents: docs,
      content: () => undefined,
      settings,
    },
  });
  flushSync();
  calls = [];
}

afterEach(() => {
  setCurrentLocale("en");
  if (app) unmount(app);
  app = null;
  target?.remove();
  clearMocks();
});

const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
  target.querySelector<T>(selector);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const press = (init: KeyboardEventInit) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init }));
const gear = () => q<HTMLButtonElement>('[data-view="settings"]')!;
const settingsTab = () => q<HTMLButtonElement>("#editor-tab-settings");
const names = () => calls.map(([c]) => c);
const docTab = () => q<HTMLButtonElement>('.tab:not([data-tab="settings"]) [role="tab"]')!;

describe("Settings tab in the workbench", () => {
  it("opens from the gear as a tab of the strip, and closes back to Welcome", async () => {
    await render();
    expect(gear().getAttribute("aria-label")).toBe("Settings (Ctrl+,)");
    expect(gear().getAttribute("aria-pressed")).toBe("false");
    expect(settingsTab()).toBeNull();
    expect(q("#editor-tab-welcome")).not.toBeNull();
    gear().click();
    flushSync();
    expect(settingsTab()!.textContent!.trim()).toBe("Settings");
    expect(settingsTab()!.getAttribute("aria-selected")).toBe("true");
    // Welcome shows only while no tab is open.
    expect(q("#editor-tab-welcome")).toBeNull();
    expect(q("#editor-panel-welcome")).toBeNull();
    expect(q("#editor-panel-settings")!.hidden).toBe(false);
    expect(gear().getAttribute("aria-pressed")).toBe("true");
    expect(q("[data-key='ui.colorScheme']")).not.toBeNull();
    q<HTMLButtonElement>('button[aria-label="Close Settings"]')!.click();
    await settle();
    expect(settingsTab()).toBeNull();
    expect(q("#editor-panel-welcome")!.hidden).toBe(false);
    expect(gear().getAttribute("aria-pressed")).toBe("false");
  });

  it("opens with Ctrl+, (Cmd+, on macOS)", async () => {
    await render();
    press({ key: ",", code: "Comma", ctrlKey: true });
    flushSync();
    expect(settingsTab()!.getAttribute("aria-selected")).toBe("true");
    unmount(app!);
    target.remove();
    await render(null, true);
    press({ key: ",", code: "Comma", ctrlKey: true });
    flushSync();
    expect(settingsTab()).toBeNull();
    press({ key: ",", code: "Comma", metaKey: true });
    flushSync();
    expect(settingsTab()).not.toBeNull();
    expect(gear().getAttribute("aria-label")).toBe("Settings (⌘,)");
  });

  it("writes settings.json when a setting changes, and the app follows", async () => {
    await render('{\n  "editor.wordWrap": "on"\n}\n');
    gear().click();
    flushSync();
    // The drop-down drawn by the app (m1-title-bar, THINK 12): open it and click Dark.
    const select = document.getElementById("setting-control-ui.colorScheme") as HTMLButtonElement;
    select.click();
    flushSync();
    document.querySelector<HTMLElement>('[role="option"][data-value="dark"]')!.click();
    await settle();
    expect(names()).toEqual(["read_settings", "write_settings"]);
    expect(calls[1]![1]).toEqual({
      file: "settings.json",
      json: { "editor.wordWrap": "on", "ui.colorScheme": "dark" },
    });
    expect(settings.get("ui.colorScheme")).toBe("dark");
  });

  it("the color theme is chosen from a list: bundled, then the user's; one that is gone stays", async () => {
    await render('{\n  "ui.theme": "gone"\n}\n');
    const themes = createSchemeController({ root: document.createElement("div"), media: null });
    const mine = { ...BUNDLED_FAMILIES[0]!, id: "mine", user: true };
    themes.setUserFamilies([mine]);
    setActiveThemeController(themes);
    const stop = settings.onChange("ui.theme", (value) => themes.setFamily(value));
    try {
      gear().click();
      await settle();
      const control = () => document.getElementById("setting-control-ui.theme")!;
      expect(control().dataset.value).toBe("gone");
      control().click();
      flushSync();
      const options = [...document.querySelectorAll<HTMLElement>('[role="option"]')];
      expect(options.map((o) => o.dataset.value)).toEqual([
        ...BUNDLED_FAMILIES.map((f) => f.id),
        "mine",
        "gone",
      ]);
      expect(options.map((o) => o.textContent!.trim())).toContain("Semola Classic");
      expect(options.at(-2)!.textContent).toContain("(your theme)");
      options.find((o) => o.dataset.value === "modern")!.click();
      await settle();
      expect(JSON.parse(disk!)).toEqual({ "ui.theme": "modern" });
      expect(themes.current().family).toBe("modern");
      expect(control().dataset.value).toBe("modern");
    } finally {
      stop();
      setActiveThemeController(null);
      themes.dispose();
    }
  });

  it("Open settings.json creates the missing file as {} and opens it in the editor", async () => {
    await render(null);
    gear().click();
    flushSync();
    q<HTMLButtonElement>("button.file")!.click();
    await settle();
    expect(names()).toEqual(["read_file", "write_settings", "read_file"]);
    expect(calls[1]![1]).toEqual({ file: "settings.json", json: {} });
    expect(docs.current()).toMatchObject({ path: SETTINGS, name: "settings.json", text: "{}\n" });
    expect(docTab().getAttribute("aria-selected")).toBe("true");
    expect(settingsTab()!.getAttribute("aria-selected")).toBe("false");
    // Opening it again only switches to it.
    settingsTab()!.click();
    flushSync();
    calls = [];
    q<HTMLButtonElement>("button.file")!.click();
    await settle();
    expect(names()).toEqual([]);
    expect(docTab().getAttribute("aria-selected")).toBe("true");
  });

  it("saving settings.json in the editor reloads the settings and the view follows", async () => {
    await render("{}\n");
    gear().click();
    flushSync();
    q<HTMLButtonElement>("button.file")!.click();
    await settle();
    const view = EditorView.findFromDOM(q(".cm-editor")!)!;
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: '{ "ui.colorScheme": "light" }\n' },
    });
    flushSync();
    calls = [];
    press({ key: "s", ctrlKey: true });
    await settle();
    expect(names()).toEqual(["write_file", "set_dirty", "read_settings"]);
    expect(settings.get("ui.colorScheme")).toBe("light");
    settingsTab()!.click();
    flushSync();
    const select = document.getElementById("setting-control-ui.colorScheme") as HTMLButtonElement;
    expect(select.dataset.value).toBe("light");
    expect(q("[data-key='ui.colorScheme']")!.dataset.modified).toBe("true");
  });

  it("Ctrl+S does nothing while the Settings tab is shown", async () => {
    await render("{}\n");
    gear().click();
    flushSync();
    q<HTMLButtonElement>("button.file")!.click();
    await settle();
    settingsTab()!.click();
    flushSync();
    calls = [];
    press({ key: "s", ctrlKey: true });
    await settle();
    expect(names()).toEqual([]);
  });

  it("labels the gear and the tab in Italian", async () => {
    await render();
    setCurrentLocale("it");
    flushSync();
    gear().click();
    flushSync();
    expect(gear().getAttribute("aria-label")).toBe("Impostazioni (Ctrl+,)");
    expect(settingsTab()!.textContent!.trim()).toBe("Impostazioni");
    expect(q('button[aria-label="Chiudi Impostazioni"]')).not.toBeNull();
  });
});
