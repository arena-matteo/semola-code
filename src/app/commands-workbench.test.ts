// The workbench's commands (m1-command-palette, S2): every user action is registered, keys come
// from keymap.json, and running a command does what the button or the old shortcut did.
import { afterEach, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import Workbench from "./Workbench.svelte";
import { createLayoutStore, type LayoutStore } from "./layout/store";
import { COMMAND_IDS } from "../lib/commands/catalog";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { createDocumentsStore } from "../lib/editor/documents";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import { createSettingsStore } from "../lib/settings/store";
import type { AppInfo } from "../lib/ipc/types";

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
let commands: CommandRegistry;
let store: LayoutStore;
let events: [string, unknown][];
let ran: [string, unknown][];
let switchResult: string | null;
let calls: string[];

function render(options: { mac?: boolean; withInfo?: boolean } = {}) {
  events = [];
  ran = [];
  calls = [];
  switchResult = null;
  mockIPC((cmd) => {
    // Asked once by the workbench at start (m1-log-access).
    if (cmd === "get_log_info")
      return {
        folder: "/opt/semola/data/logs",
        file: "/opt/semola/data/logs/semola-1.log",
        level: "info",
        captureContent: false,
      };
    if (cmd === "set_watched") return { roots: 0, files: 0, ignored: 0, polled: 0 };
    if (cmd !== "plugin:log|log" && !cmd.startsWith("plugin:event|")) calls.push(cmd);
    if (cmd === "pick_open_file") return null;
    return null;
  });
  commands = createCommandRegistry((name, fields) => ran.push([name, fields]));
  store = createLayoutStore();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info: options.withInfo === false ? null : info,
      error: null,
      store,
      log: (name: string, fields?: unknown) => events.push([name, fields]),
      mac: options.mac ?? false,
      documents: createDocumentsStore(),
      content: () => undefined,
      settings: createSettingsStore({ read: async () => ({}), write: async () => undefined }),
      commands,
      switchLanguage: async () => switchResult,
    },
  });
  flushSync();
}

afterEach(() => {
  setCurrentLocale("en");
  if (app) unmount(app);
  app = null;
  target?.remove();
  clearMocks();
});

const q = (selector: string) => target.querySelector<HTMLElement>(selector);
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const press = (init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { cancelable: true, ...init });
  window.dispatchEvent(event);
  flushSync();
  return event;
};
const state = () => store.current();

describe("workbench commands", () => {
  it("registers every catalog command, and removes them on unmount", () => {
    render();
    expect(commands.list().map((c) => c.id)).toEqual([...COMMAND_IDS]);
    expect(commands.get("workbench.action.togglePanel")).toMatchObject({
      title: "command.workbench.action.togglePanel",
      category: "command.category.view",
    });
    unmount(app!);
    app = null;
    expect(commands.list()).toEqual([]);
  });

  it("runs the layout commands from the keymap and logs them", async () => {
    render();
    press({ key: "b", code: "KeyB", ctrlKey: true });
    await settle();
    expect(state().sidebarVisible).toBe(false);
    expect(events).toContainEqual([
      "layout.toggle",
      { region: "sidebar", visible: false, via: "keyboard" },
    ]);
    expect(ran).toContainEqual([
      "command.run",
      { id: "workbench.action.toggleSidebarVisibility", source: "keyboard" },
    ]);
    await commands.run("workbench.action.togglePanel", "palette");
    flushSync();
    expect(state().panelVisible).toBe(false);
    expect(events).toContainEqual([
      "layout.toggle",
      { region: "panel", visible: false, via: "palette" },
    ]);
  });

  it("Show Explorer and Show Search show their view and never hide the side bar", async () => {
    render();
    expect(state()).toMatchObject({ activeView: "explorer", sidebarVisible: true });
    press({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true });
    await settle();
    expect(state()).toMatchObject({ activeView: "explorer", sidebarVisible: true });
    press({ key: "F", code: "KeyF", ctrlKey: true, shiftKey: true });
    await settle();
    expect(state()).toMatchObject({ activeView: "search", sidebarVisible: true });
    expect(events).toContainEqual(["layout.view", { view: "search" }]);
    press({ key: "b", code: "KeyB", ctrlKey: true });
    await settle();
    press({ key: "E", code: "KeyE", ctrlKey: true, shiftKey: true });
    await settle();
    expect(state()).toMatchObject({ activeView: "explorer", sidebarVisible: true });
    expect(events.at(-1)).toEqual([
      "layout.toggle",
      { region: "sidebar", visible: true, via: "keyboard" },
    ]);
  });

  it("bound keys are always taken from the webview, even when the command cannot run", async () => {
    render();
    // No document is open: Save cannot run, but Ctrl+S must not reach the webview.
    expect(commands.enabled("workbench.action.files.save")).toBe(false);
    expect(commands.enabled("workbench.action.files.saveAs")).toBe(false);
    expect(press({ key: "s", code: "KeyS", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(press({ key: "k", code: "KeyK", ctrlKey: true }).defaultPrevented).toBe(false);
    await settle();
    expect(calls).toEqual([]);
    expect(ran).toEqual([]);
  });

  it("opens a file, the settings and settings.json through commands", async () => {
    render();
    press({ key: "o", code: "KeyO", ctrlKey: true });
    await settle();
    expect(calls).toEqual(["pick_open_file"]);
    await commands.run("workbench.action.openSettings", "palette");
    flushSync();
    expect(q("#editor-tab-settings")!.getAttribute("aria-selected")).toBe("true");
    expect(commands.enabled("workbench.action.openSettingsJson")).toBe(true);
  });

  it("Open Settings (JSON) needs the data directory", () => {
    render({ withInfo: false });
    expect(commands.enabled("workbench.action.openSettingsJson")).toBe(false);
  });

  it("the language command and the status-bar item share the error message", async () => {
    render();
    switchResult = "Could not save";
    await commands.run("workbench.action.switchLanguage", "palette");
    flushSync();
    expect(q('[data-item="locale-error"]')!.textContent).toContain("Could not save");
    switchResult = null;
    q('[data-item="locale"]')!.click();
    await settle();
    expect(q('[data-item="locale-error"]')).toBeNull();
    expect(ran).toContainEqual([
      "command.run",
      { id: "workbench.action.switchLanguage", source: "button" },
    ]);
  });

  it("tooltips show the keymap's labels, per OS", () => {
    render({ mac: true });
    expect(q('[data-view="settings"]')!.getAttribute("aria-label")).toBe("Settings (⌘,)");
    expect(q('[data-toggle="sidebar"]')!.getAttribute("aria-label")).toContain("⌘B");
    expect(q('[data-toggle="panel"]')!.getAttribute("aria-label")).toContain("⌘J");
    expect(q('.content [data-start="workbench.action.files.openFile"] kbd')!.textContent).toBe(
      "⌘O",
    );
  });
});
