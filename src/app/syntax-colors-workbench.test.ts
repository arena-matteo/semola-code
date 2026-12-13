// The Syntax Colors tab inside the mounted workbench (m1-syntax-palettes CR-001, THINK r3 19): at
// the owner's check, Dark in the tab seemed to turn the whole app dark and opening Settings or
// Syntax Colors seemed to hide the explorer. Neither happens; this keeps it so.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { realSettingsIo } from "../lib/settings/app";
import { createSettingsStore, type SettingsStore } from "../lib/settings/store";
import type { AppInfo } from "../lib/ipc/types";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import {
  createSchemeController,
  setActiveThemeController,
  type SchemeController,
} from "./style/scheme";
import {
  createPaletteController,
  setActivePaletteController,
  type PaletteIo,
} from "./style/syntax-palette-controller";

beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

const info: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: "/opt/semola/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let writes: Record<string, unknown>[];
let docs: DocumentsStore;
let settings: SettingsStore;
let theme: SchemeController;
let events: [string, unknown][];

async function render() {
  writes = [];
  events = [];
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "plugin:log|log":
      case "set_dirty":
        return null;
      case "set_watched":
        return { roots: 0, files: 0, ignored: 0, polled: 0 };
      case "get_log_info":
        return { folder: "/l", file: "/l/s.log", level: "info", captureContent: false };
      case "read_settings":
        return {};
      case "read_file":
        return {
          text: "x = 1\n",
          encoding: "UTF-8",
          hadBom: false,
          hadErrors: false,
          eol: "lf",
          mixedEol: false,
          isBinary: false,
          size: 6,
        };
      case "write_settings":
        writes.push(args.json as Record<string, unknown>);
        return null;
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  });
  theme = createSchemeController({
    root: document.createElement("div"),
    media: null,
    log: () => undefined,
  });
  setActiveThemeController(theme);
  const io: PaletteIo = {
    list: async () => ({
      palettes: [{ file: "p.json", json: { version: 1, id: "p", name: "P" } }],
      errors: [],
      skipped: 0,
    }),
    write: async () => undefined,
    remove: async () => undefined,
  };
  const palettes = createPaletteController({ theme, io, log: () => undefined });
  await palettes.load();
  setActivePaletteController(palettes);
  docs = createDocumentsStore();
  settings = createSettingsStore(realSettingsIo);
  await settings.load();
  // As App.svelte does: the theme follows ui.colorScheme.
  settings.onChange("ui.colorScheme", (value) => theme.setSetting(value));
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: (name: string, fields?: unknown) => void events.push([name, fields]),
      mac: false,
      documents: docs,
      content: () => undefined,
      settings,
    },
  });
  flushSync();
}

afterEach(() => {
  setCurrentLocale("en");
  if (app) unmount(app);
  app = null;
  target?.remove();
  setActiveThemeController(null);
  setActivePaletteController(null);
  document.getElementById("wb-syntax-palette")?.remove();
  clearMocks();
});

const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
  target.querySelector<T>(selector);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};

describe("Syntax Colors in the workbench", () => {
  // CR-002 (THINK r4 24): the explorer makes room for Settings and Syntax Colors.
  it("opening Settings closes the explorer; Syntax Colors keeps it closed; closing them reopens it", async () => {
    await render();
    expect(q(".sidebar")).not.toBeNull();
    q<HTMLButtonElement>('[data-view="settings"]')!.click();
    await settle();
    expect(q("#editor-tab-settings")).not.toBeNull();
    expect(q(".sidebar")).toBeNull();
    docs.showSpecial("syntaxColors");
    await settle();
    expect(q(".sidebar")).toBeNull();
    await docs.close("syntaxColors");
    await settle();
    expect(q(".sidebar")).toBeNull();
    await docs.close("settings");
    await settle();
    expect(q(".sidebar")).not.toBeNull();
    expect(events.filter(([name]) => name === "layout.toggle")).toEqual([
      ["layout.toggle", { region: "sidebar", visible: false, via: "tab" }],
      ["layout.toggle", { region: "sidebar", visible: true, via: "tab" }],
    ]);
  });

  it("returning to a file tab opens the explorer again", async () => {
    await render();
    await docs.openPath("/p/a.py");
    await settle();
    const file = docs.current()!.id;
    docs.showSpecial("syntaxColors");
    await settle();
    expect(q(".sidebar")).toBeNull();
    docs.activate(file);
    await settle();
    expect(q(".sidebar")).not.toBeNull();
    // And again, back to the tab.
    docs.activate("syntaxColors");
    await settle();
    expect(q(".sidebar")).toBeNull();
  });

  it("the user's choice wins: opened by hand it stays; closed before it stays closed", async () => {
    await render();
    docs.showSpecial("settings");
    await settle();
    expect(q(".sidebar")).toBeNull();
    // Opened by hand while Settings is shown: it stays open after leaving.
    q<HTMLButtonElement>('[data-view="explorer"]')!.click();
    await settle();
    expect(q(".sidebar")).not.toBeNull();
    await docs.close("settings");
    await settle();
    expect(q(".sidebar")).not.toBeNull();
    // Closed by the user before: opening and closing Settings leaves it closed.
    q<HTMLButtonElement>('[data-view="explorer"]')!.click();
    await settle();
    expect(q(".sidebar")).toBeNull();
    docs.showSpecial("settings");
    await settle();
    await docs.close("settings");
    await settle();
    expect(q(".sidebar")).toBeNull();
  });

  // CR-002 (THINK r4 23): Light/Dark in the tab is the app's Color scheme.
  it("Dark in the tab saves ui.colorScheme dark and the whole app follows", async () => {
    await render();
    docs.showSpecial("syntaxColors");
    await settle();
    expect(theme.current().scheme).toBe("light");
    q<HTMLButtonElement>('.switch [data-variant="dark"]')!.click();
    await settle();
    expect(writes.at(-1)).toMatchObject({ "ui.colorScheme": "dark" });
    expect(settings.get("ui.colorScheme")).toBe("dark");
    expect(theme.current().scheme).toBe("dark");
    expect(q<HTMLElement>(".sample .cm-editor")!.dataset.scheme).toBe("dark");
    q<HTMLButtonElement>('.switch [data-variant="light"]')!.click();
    await settle();
    expect(writes.at(-1)).toMatchObject({ "ui.colorScheme": "light" });
    expect(theme.current().scheme).toBe("light");
  });
});
