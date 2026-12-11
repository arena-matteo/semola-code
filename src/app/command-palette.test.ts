// The command palette (m1-command-palette, S3): alone with a fake registry, and inside the mounted
// workbench, where a command run from the palette acts on the app.
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import CommandPalette from "./CommandPalette.svelte";
import Workbench from "./Workbench.svelte";
import { createLayoutStore, type LayoutStore } from "./layout/store";
import { COMMANDS, type CommandId } from "../lib/commands/catalog";
import { bindingsFor } from "../lib/commands/keymap";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { createDocumentsStore } from "../lib/editor/documents";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import { createSettingsStore } from "../lib/settings/store";
import type { AppInfo } from "../lib/ipc/types";

let app: Record<string, unknown> | null = null;
let target: HTMLElement;

afterEach(() => {
  setCurrentLocale("en");
  if (app) unmount(app);
  app = null;
  target?.remove();
  clearMocks();
});

const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
  document.querySelector<T>(selector);
const input = () => q<HTMLInputElement>('[role="combobox"]')!;
const options = () => [...document.querySelectorAll<HTMLElement>('[role="option"]')];
const texts = () => options().map((o) => o.querySelector(".title")!.textContent);
const selected = () => options().find((o) => o.getAttribute("aria-selected") === "true");
const type = (text: string) => {
  input().value = text;
  input().dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
};
const key = (name: string) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
  input().dispatchEvent(event);
  flushSync();
  return event;
};

describe("command palette", () => {
  let registry: CommandRegistry;
  let ran: string[];
  let closed: number;

  function render(ids: CommandId[], options: { mac?: boolean; disabled?: CommandId[] } = {}) {
    registry = createCommandRegistry(() => undefined);
    for (const id of ids) {
      registry.register({
        id,
        ...COMMANDS[id],
        run: vi.fn(),
        when: () => !(options.disabled ?? []).includes(id),
      });
    }
    ran = [];
    closed = 0;
    target = document.createElement("div");
    document.body.appendChild(target);
  }

  function open(options: { mac?: boolean } = {}) {
    app = mount(CommandPalette, {
      target,
      props: {
        commands: registry,
        bindings: bindingsFor(options.mac ?? false),
        mac: options.mac ?? false,
        hidden: ["workbench.action.showCommands"],
        onrun: (id: string) => ran.push(id),
        onclose: () => closed++,
      },
    });
    flushSync();
  }

  const ALL: CommandId[] = [
    "workbench.action.showCommands",
    "workbench.action.toggleSidebarVisibility",
    "workbench.action.togglePanel",
    "workbench.action.files.save",
    "workbench.action.files.saveAs",
    "workbench.action.openSettings",
    "workbench.action.switchLanguage",
  ];

  it("lists the enabled commands by title with their shortcuts, focused and accessible", () => {
    render(ALL, { disabled: ["workbench.action.files.saveAs"] });
    open();
    expect(document.activeElement).toBe(input());
    expect(input().getAttribute("aria-label")).toBe("Type the name of a command to run");
    expect(q('[role="dialog"]')!.getAttribute("aria-label")).toBe("Command palette");
    expect(texts()).toEqual([
      "File: Save",
      "Preferences: Open Settings",
      "Preferences: Switch Interface Language (EN / IT)",
      "View: Toggle Panel",
      "View: Toggle Side Bar",
    ]);
    const save = options()[0]!;
    expect(save.querySelector("kbd")!.textContent).toBe("Ctrl+S");
    expect(options()[2]!.querySelector("kbd")).toBeNull();
    expect(input().getAttribute("aria-activedescendant")).toBe("palette-option-0");
    expect(selected()).toBe(save);
    expect(q('[role="status"]')!.textContent!.trim()).toBe("5 commands");
  });

  it("ranks by the fuzzy matcher and highlights the matched letters", () => {
    render(ALL);
    open();
    type("tog pan");
    expect(texts()[0]).toBe("View: Toggle Panel");
    const marks = [...options()[0]!.querySelectorAll("mark")].map((m) => m.textContent);
    expect(marks).toEqual(["Tog", "Pan"]);
    type("zzz");
    expect(options()).toEqual([]);
    expect(document.body.textContent).toContain("No matching commands");
    expect(q('[role="status"]')!.textContent!.trim()).toBe("0 commands");
    expect(input().hasAttribute("aria-activedescendant")).toBe(false);
    expect(key("Enter").defaultPrevented).toBe(true);
    expect(ran).toEqual([]);
  });

  it("puts the commands run in this session first when the query is empty", async () => {
    render(ALL);
    await registry.run("workbench.action.togglePanel", "keyboard");
    await registry.run("workbench.action.openSettings", "palette");
    open();
    expect(texts().slice(0, 2)).toEqual(["Preferences: Open Settings", "View: Toggle Panel"]);
    expect(options()[0]!.textContent).toContain("recently used");
    expect(options()[2]!.textContent).not.toContain("recently used");
  });

  it("moves with the arrow keys (wrapping), PageUp/PageDown and Home/End, and runs with Enter", () => {
    render(ALL);
    open();
    key("ArrowUp");
    expect(selected()!.textContent).toContain("Toggle Side Bar");
    key("ArrowDown");
    expect(selected()!.textContent).toContain("File: Save");
    key("End");
    expect(input().getAttribute("aria-activedescendant")).toBe("palette-option-5");
    key("Home");
    key("PageDown");
    expect(input().getAttribute("aria-activedescendant")).toBe("palette-option-5");
    key("PageUp");
    expect(input().getAttribute("aria-activedescendant")).toBe("palette-option-0");
    key("ArrowDown");
    key("Enter");
    expect(ran).toEqual(["workbench.action.files.saveAs"]);
    // Typing selects the first result again.
    key("ArrowDown");
    type("panel");
    expect(input().getAttribute("aria-activedescendant")).toBe("palette-option-0");
  });

  it("runs a clicked row; Esc and a click outside close it", () => {
    render(ALL);
    open();
    options()[1]!.click();
    expect(ran).toEqual(["workbench.action.files.saveAs"]);
    key("Escape");
    expect(closed).toBe(1);
    q(".backdrop")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(closed).toBe(2);
  });

  it("finds Italian titles and English ones in an Italian UI, with macOS labels", () => {
    setCurrentLocale("it");
    render(ALL);
    open({ mac: true });
    type("pannello");
    expect(texts()[0]).toBe("Visualizza: Mostra/nascondi pannello");
    expect(options()[0]!.querySelector("kbd")!.textContent).toBe("⌘J");
    type("toggle panel");
    expect(texts()[0]).toBe("Visualizza: Mostra/nascondi pannello");
    // Matched on the English title: nothing to highlight in the Italian one.
    expect(options()[0]!.querySelector("mark")).toBeNull();
    expect(input().getAttribute("aria-label")).toBe("Digita il nome di un comando da eseguire");
  });
});

describe("command palette in the workbench", () => {
  const info: AppInfo = {
    version: "0.0.0",
    os: "linux",
    dataDir: "/opt/semola/data",
    dataDirIsPortable: true,
    dataDirWarnings: [],
    nativeQuestions: true,
  };
  let store: LayoutStore;
  let registry: CommandRegistry;
  let logged: [string, unknown][];

  function render(mac = false) {
    mockIPC(() => null);
    store = createLayoutStore();
    logged = [];
    registry = createCommandRegistry((name, fields) => logged.push([name, fields]));
    target = document.createElement("div");
    document.body.appendChild(target);
    app = mount(Workbench, {
      target,
      props: {
        info,
        error: null,
        store,
        log: () => undefined,
        mac,
        documents: createDocumentsStore(),
        content: () => undefined,
        settings: createSettingsStore({ read: async () => ({}), write: async () => undefined }),
        commands: registry,
      },
    });
    flushSync();
  }

  const press = (init: KeyboardEventInit) => {
    window.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init }));
    flushSync();
  };
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    flushSync();
  };

  it("opens with Ctrl+Shift+P, runs Toggle Panel and gives the focus back", async () => {
    render();
    const gear = q<HTMLButtonElement>('[data-view="settings"]')!;
    gear.focus();
    press({ key: "P", code: "KeyP", ctrlKey: true, shiftKey: true });
    expect(document.activeElement).toBe(input());
    expect(texts()).not.toContain("View: Show All Commands");
    type("toggle panel");
    key("Enter");
    await settle();
    expect(q('[role="combobox"]')).toBeNull();
    expect(store.current().panelVisible).toBe(false);
    expect(logged).toContainEqual([
      "command.run",
      { id: "workbench.action.togglePanel", source: "palette" },
    ]);
    expect(document.activeElement).toBe(gear);
    // Recently used first next time.
    press({ key: "F1", code: "F1" });
    expect(texts()[0]).toBe("View: Toggle Panel");
    key("Escape");
    expect(q('[role="combobox"]')).toBeNull();
    expect(document.activeElement).toBe(gear);
  });

  it("opens with Cmd+Shift+P on macOS and runs Open Settings", async () => {
    render(true);
    press({ key: "p", code: "KeyP", metaKey: true, shiftKey: true });
    type("open settings");
    expect(texts()[0]).toBe("Preferences: Open Settings");
    expect(options()[0]!.querySelector("kbd")!.textContent).toBe("⌘,");
    key("Enter");
    await settle();
    expect(q("#editor-tab-settings")!.getAttribute("aria-selected")).toBe("true");
  });

  it("does not list commands that cannot run now", () => {
    render();
    press({ key: "F1", code: "F1" });
    expect(texts()).not.toContain("File: Save");
    expect(texts()).toContain("File: Open File…");
  });
});
