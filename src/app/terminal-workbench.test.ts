// The terminal in the workbench (m1-terminal-panel, THINK decision 3): started on the first show
// of the Terminal tab, kept mounted while the panel is hidden or shows Output, Ctrl+` bound.
// Several terminals in their tabs (CR-001), with a fake xterm and a fake back end.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { createSessionKeeper, SESSION_DELAY, type SessionKeeper } from "./session.svelte";
import type { TerminalEvent } from "../lib/ipc/types";

/** A shell started by the workbench, as the back end sees it. */
interface Shell {
  cwd: string | undefined;
  typed: string;
  killed: boolean;
  emit: (event: TerminalEvent) => void;
}

const fakes = vi.hoisted(() => {
  const shells: unknown[] = [];
  /** xterm: the text written, and what is typed in it. */
  class Terminal {
    cols = 80;
    rows = 24;
    text = "";
    input: (data: string) => void = () => undefined;
    element: HTMLElement | null = null;
    unicode = { activeVersion: "6" };
    options: Record<string, unknown>;
    constructor(options: Record<string, unknown>) {
      this.options = { ...options };
    }
    loadAddon() {}
    open(host: HTMLElement) {
      this.element = document.createElement("textarea");
      host.appendChild(this.element);
      Object.assign(host, { screen: this });
    }
    write(data: string, done?: () => void) {
      this.text += data;
      done?.();
    }
    /** As xterm: the handler is asked first; what it lets through is typed in the shell. */
    attachCustomKeyEventHandler(handler: (event: KeyboardEvent) => boolean) {
      this.element!.addEventListener("keydown", (event) => {
        if (handler(event)) this.input(`<${event.key}>`);
      });
    }
    onData(handler: (data: string) => void) {
      this.input = handler;
    }
    onResize() {}
    hasSelection = () => false;
    getSelection = () => "";
    focus() {
      this.element?.focus();
    }
    clear() {
      this.text = "";
    }
    dispose() {}
  }
  return { shells, Terminal };
});

vi.mock("@xterm/xterm", () => ({ Terminal: fakes.Terminal }));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class {} }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/addon-unicode11", () => ({ Unicode11Addon: class {} }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));
vi.mock("../lib/ipc/terminal", async (original) => ({
  ...(await original<object>()),
  spawnTerminal: async (options: { cwd?: string }, onEvent: (event: TerminalEvent) => void) => {
    const shell: Shell = { cwd: options.cwd, typed: "", killed: false, emit: onEvent };
    fakes.shells.push(shell);
    return {
      id: `t${fakes.shells.length}`,
      write: async (data: string) => void (shell.typed += data),
      resize: async () => undefined,
      ack: async () => undefined,
      kill: async () => void (shell.killed = true),
    };
  },
}));

import Workbench from "./Workbench.svelte";
import type { AppInfo } from "../lib/ipc/types";
import { createLayoutStore, type LayoutStore } from "./layout/store";
import { bindingsFor, commandForEvent } from "../lib/commands/keymap";
import { CATEGORY_IDS, categoryVariable } from "../lib/editor/syntax";
import {
  ANSI,
  HUE_LIMIT,
  HUES,
  hueDistance,
  hueOf,
  PALETTE_CATEGORIES,
  terminalColors,
  THEME_TOKENS,
} from "../lib/terminal/theme";
import { BUNDLED_THEMES } from "./style/bundled-themes";
import { PALETTE_KEYS } from "./style/themes";
import { cssVariable } from "./style/tokens";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import {
  createWorkspaceStore,
  type WorkspaceState,
  type WorkspaceStore,
} from "../lib/workspace/workspace";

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

function render(): LayoutStore {
  const store = createLayoutStore();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: { info, error: null, store, log: () => {}, mac: false },
  });
  flushSync();
  return store;
}

const q = <T extends HTMLElement = HTMLElement>(s: string) => target.querySelector<T>(s);

/** The terminal starts after the first paint (two animation frames). */
async function painted(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
  flushSync();
}

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target.remove();
});

describe("terminal in the workbench", () => {
  it("is not started while the panel shows Output", async () => {
    const store = createLayoutStore();
    store.selectPanelTab("output");
    target = document.createElement("div");
    document.body.appendChild(target);
    app = mount(Workbench, {
      target,
      props: { info, error: null, store, log: () => {}, mac: false },
    });
    await painted();
    expect(q('section[aria-label="Panel"] .terminal')).toBeNull();
    store.selectPanelTab("terminal");
    flushSync();
    expect(q('section[aria-label="Panel"] .terminal [data-testid="terminal-host"]')).not.toBeNull();
  });

  it("waits for the first paint, then stays mounted, hidden, when the panel is hidden", async () => {
    const store = render();
    expect(q('[data-testid="terminal-host"]')).toBeNull();
    await painted();
    const host = q('[data-testid="terminal-host"]');
    expect(host).not.toBeNull();
    store.togglePanel();
    flushSync();
    expect(q('section[aria-label="Panel"]')!.classList.contains("hidden")).toBe(true);
    expect(q('[data-testid="terminal-host"]')).toBe(host);
    store.togglePanel();
    store.selectPanelTab("output");
    flushSync();
    expect(q('[data-testid="terminal-host"]')).toBe(host);
    expect(q('section[aria-label="Panel"] .terminal')!.classList.contains("hidden")).toBe(true);
  });

  it("binds Ctrl+` to Toggle Terminal on every system", () => {
    const e = { key: "`", code: "Backquote", ctrlKey: true, metaKey: false, altKey: false };
    const ev = { ...e, shiftKey: false, repeat: false, defaultPrevented: false };
    expect(commandForEvent(ev, bindingsFor(false))).toBe(
      "workbench.action.terminal.toggleTerminal",
    );
    expect(commandForEvent(ev, bindingsFor(true))).toBe("workbench.action.terminal.toggleTerminal");
  });
});

describe("several terminals in the workbench (CR-001)", () => {
  const shells = fakes.shells as Shell[];
  let commands: CommandRegistry;
  let store: LayoutStore;
  let logged: [string, unknown][];

  beforeEach(() => void (shells.length = 0));

  const settle = async () => {
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    flushSync();
  };
  async function open(
    folders: string[] = [],
    session?: SessionKeeper,
    panel = true,
    startup?: Promise<void>,
  ) {
    store = createLayoutStore();
    if (!panel) store.togglePanel();
    const workspace = createWorkspaceStore();
    const state: WorkspaceState = {
      ...workspace.state(),
      folders: folders.map((path) => ({ path, name: null, exists: true })),
    };
    const withFolders: WorkspaceStore = {
      ...workspace,
      state: () => state,
      subscribe: (run) => {
        run(state);
        return () => undefined;
      },
    };
    commands = createCommandRegistry(() => undefined);
    logged = [];
    target = document.createElement("div");
    document.body.appendChild(target);
    const log = (name: string, fields: unknown) => void logged.push([name, fields]);
    app = mount(Workbench, {
      target,
      props: {
        info,
        error: null,
        store,
        log,
        mac: false,
        commands,
        workspace: withFolders,
        session,
        startup,
      },
    });
    await painted();
    await settle();
  }
  const run = async (id: string) => {
    await commands.run(id, "palette");
    await settle();
  };
  const tabs = () => [...target.querySelectorAll<HTMLElement>('.terminal-tabs [role="tab"]')];
  const names = () => tabs().map((tab) => tab.querySelector(".name")!.textContent);
  const selected = () =>
    tabs()
      .find((tab) => tab.getAttribute("aria-selected") === "true")
      ?.querySelector(".name")!.textContent;
  const hosts = () => [...target.querySelectorAll<HTMLElement>('[data-testid="terminal-host"]')];
  /** The terminal on screen: the only one whose panel is not hidden. */
  const shown = () => {
    const visible = hosts().filter((host) => !host.closest(".item")!.classList.contains("hidden"));
    expect(visible).toHaveLength(1);
    return visible[0] as HTMLElement & { screen: InstanceType<typeof fakes.Terminal> };
  };
  const click = async (element: HTMLElement) => {
    element.click();
    await settle();
  };

  it("starts with one tab; Ctrl+Shift+` and + open others, with the keyboard", async () => {
    await open();
    expect(names()).toEqual(["Terminal 1"]);
    expect(shells).toHaveLength(1);
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "~",
        code: "Backquote",
        ctrlKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await settle();
    await click(q(".terminal-tabs .new")!);
    expect(names()).toEqual(["Terminal 1", "Terminal 2", "Terminal 3"]);
    expect(selected()).toBe("Terminal 3");
    expect(shells).toHaveLength(3);
    expect(shown().contains(document.activeElement)).toBe(true);
    expect(logged.filter(([name]) => name === "terminal.new")).toEqual([
      ["terminal.new", { source: "keyboard", count: 2 }],
      ["terminal.new", { source: "button", count: 3 }],
    ]);
  });

  /** The session file with these terminals, and what is written in it. */
  async function lastTime(tabs: unknown[], active: number) {
    const disk: Record<string, unknown> = { terminals: { tabs, active } };
    const session = createSessionKeeper({
      read: () => Promise.resolve({ ...disk }),
      write: (section, json) => {
        disk[section] = json;
        return Promise.resolve();
      },
      log: () => undefined,
    });
    await session.start();
    return { session, disk };
  }
  const TABS = [
    { number: 1, name: "server", folder: "/w/app" },
    { number: 3, folder: "/w/docs" },
    { number: 2, name: "old", folder: "/w/gone" },
    { number: 4, name: "home", folder: null },
  ];

  it("comes back with names, order and folders; a shell starts when its tab is shown", async () => {
    const { session, disk } = await lastTime(TABS, 1);
    await open(["/w/app", "/w/docs"], session);
    expect(names()).toEqual(["server", "Terminal 3", "old", "home"]);
    expect(selected()).toBe("Terminal 3");
    expect(shells.map((shell) => shell.cwd)).toEqual(["/w/docs"]);
    await click(tabs()[0]!);
    expect(shown().contains(document.activeElement)).toBe(true);
    // Its folder is not of the project: the one of a new terminal.
    await click(tabs()[2]!);
    await click(tabs()[3]!);
    expect(shells.map((shell) => shell.cwd)).toEqual(["/w/docs", "/w/app", "/w/app", undefined]);
    // Shown again: the same shell.
    await click(tabs()[1]!);
    expect(shells).toHaveLength(4);
    await vi.waitFor(() =>
      expect(disk.terminals).toEqual({
        // The folder that is not open now is remembered all the same.
        tabs: TABS,
        active: 1,
      }),
    );
  });

  it("a hidden panel starts no shell and forgets no terminal", async () => {
    const { session, disk } = await lastTime(TABS, 0);
    await open(["/w/app"], session, false);
    expect(shells).toHaveLength(0);
    await new Promise((resolve) => setTimeout(resolve, SESSION_DELAY + 50));
    expect(disk.terminals).toEqual({ tabs: TABS, active: 0 });
    await run("workbench.action.terminal.toggleTerminal");
    expect(names()).toEqual(["server", "Terminal 3", "old", "home"]);
    expect(shells).toHaveLength(1);
  });

  it("a new terminal asked while the app starts comes after those of the last time", async () => {
    let started: () => void = () => undefined;
    const startup = new Promise<void>((resolve) => (started = resolve));
    const { session } = await lastTime(TABS.slice(0, 2), 0);
    await open(["/w/app"], session, true, startup);
    void commands.run("workbench.action.terminal.new", "keyboard");
    await settle();
    expect(shells).toHaveLength(0);
    started();
    await settle();
    expect(names()).toEqual(["server", "Terminal 3", "Terminal 2"]);
    expect(selected()).toBe("Terminal 2");
  });

  it("a new terminal asked with the panel hidden comes after those of the last time", async () => {
    const { session } = await lastTime(TABS.slice(0, 2), 0);
    await open(["/w/app"], session, false);
    await run("workbench.action.terminal.new");
    expect(names()).toEqual(["server", "Terminal 3", "Terminal 2"]);
    expect(selected()).toBe("Terminal 2");
    // Only the one on the screen has a shell.
    expect(shells).toHaveLength(1);
  });

  it("each keeps its own shell and text; a hidden one goes on working", async () => {
    await open();
    await run("workbench.action.terminal.new");
    shown().screen.input("two");
    await click(tabs()[0]!);
    expect(selected()).toBe("Terminal 1");
    shown().screen.input("one");
    expect(shells.map((shell) => shell.typed)).toEqual(["one", "two"]);
    shells[1]!.emit({ kind: "data", data: "still here" });
    expect(shown().screen.text).toBe("");
    await click(tabs()[1]!);
    expect(shown().screen.text).toBe("still here");
    expect(shells.some((shell) => shell.killed)).toBe(false);
  });

  it("closing a tab ends its shell only; the neighbor is shown", async () => {
    await open();
    await run("workbench.action.terminal.new");
    await run("workbench.action.terminal.new");
    await click(tabs()[1]!);
    await click(target.querySelectorAll<HTMLElement>(".terminal-tabs .close")[1]!);
    expect(names()).toEqual(["Terminal 1", "Terminal 3"]);
    expect(selected()).toBe("Terminal 3");
    expect(shells.map((shell) => shell.killed)).toEqual([false, true, false]);
    expect(hosts()).toHaveLength(2);
    await run("workbench.action.terminal.new");
    expect(names()).toEqual(["Terminal 1", "Terminal 3", "Terminal 2"]);
  });

  it("closing the last one hides the panel; showing it again opens a new one", async () => {
    await open();
    await run("workbench.action.terminal.closeTab");
    expect(store.current().panelVisible).toBe(false);
    expect(shells.map((shell) => shell.killed)).toEqual([true]);
    expect(hosts()).toHaveLength(0);
    expect(commands.enabled("workbench.action.terminal.closeTab")).toBe(false);
    await run("workbench.action.terminal.toggleTerminal");
    expect(store.current().panelVisible).toBe(true);
    expect(names()).toEqual(["Terminal 1"]);
    expect(shells).toHaveLength(2);
    expect(logged).toContainEqual(["terminal.close", { count: 0 }]);
  });

  it("a shell that ends keeps its tab; a key starts a new one there (owner's decision)", async () => {
    await open();
    await run("workbench.action.terminal.new");
    shells[1]!.emit({ kind: "exit", code: 0 });
    await settle();
    expect(names()).toEqual(["Terminal 1", "Terminal 2"]);
    expect(tabs()[1]!.textContent).toContain("(ended)");
    expect(shown().screen.text).toContain("Process ended (code 0)");
    shown().screen.input("x");
    await settle();
    expect(shells).toHaveLength(3);
    expect(tabs()[1]!.textContent).not.toContain("(ended)");
  });

  it("switches Terminal, Output and Epoch in a column of icons, with their names and the keyboard", async () => {
    await open();
    const column = q('section[aria-label="Panel"] > [role="tablist"]')!;
    expect(column.getAttribute("aria-orientation")).toBe("vertical");
    const buttons = [...column.querySelectorAll<HTMLElement>('[role="tab"]')];
    expect(buttons.map((b) => [b.title, b.getAttribute("aria-label"), b.tabIndex])).toEqual([
      ["Terminal", "Terminal", 0],
      ["Output", "Output", -1],
      ["Epoch", "Epoch", -1],
    ]);
    // Icons only; the terminals' tabs are not in the column.
    expect(column.textContent!.trim()).toBe("");
    expect(column.querySelectorAll("svg")).toHaveLength(3);
    expect(column.contains(q(".terminal-tabs"))).toBe(false);
    const press = (key: string) =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    buttons[0]!.focus();
    press("ArrowDown");
    expect(document.activeElement).toBe(buttons[1]);
    press("ArrowDown");
    expect(document.activeElement).toBe(buttons[2]);
    press("ArrowDown");
    expect(document.activeElement).toBe(buttons[0]);
    press("End");
    expect(document.activeElement).toBe(buttons[2]);
    expect(buttons[0]!.getAttribute("aria-selected")).toBe("true"); // moved, not selected
    await click(buttons[1]!);
    expect(store.current().activePanelTab).toBe("output");
    expect(buttons.map((b) => b.tabIndex)).toEqual([-1, 0, -1]);
    await click(buttons[0]!);
    expect(selected()).toBe("Terminal 1");
    expect(shells).toHaveLength(1);
  });

  it("shows the tabs with the Terminal tab only, and Clear and Kill act on the active one", async () => {
    await open();
    await run("workbench.action.terminal.new");
    shells.forEach((shell) => shell.emit({ kind: "data", data: "text" }));
    await run("workbench.action.terminal.clear");
    expect(shown().screen.text).toBe("");
    await run("workbench.action.terminal.kill");
    expect(shells.map((shell) => shell.killed)).toEqual([false, true]);
    expect(names()).toHaveLength(2);
    store.selectPanelTab("output");
    await settle();
    expect(q(".terminal-tabs")).toBeNull();
    store.selectPanelTab("terminal");
    await settle();
    expect(selected()).toBe("Terminal 2");
    expect(shells).toHaveLength(2);
  });

  it("asks for the folder when the workspace has several; Esc opens nothing", async () => {
    await open(["/w/app", "/w/docs"]);
    // The first one, opened with the panel, does not ask.
    expect(shells.map((shell) => shell.cwd)).toEqual(["/w/app"]);
    void commands.run("workbench.action.terminal.new", "button");
    await settle();
    const rows = () => [...document.querySelectorAll<HTMLElement>(".quick-pick [data-item]")];
    expect(rows().map((row) => row.dataset.item)).toEqual(["/w/app", "/w/docs"]);
    expect(shells).toHaveLength(1);
    await click(rows()[1]!);
    expect(shells.map((shell) => shell.cwd)).toEqual(["/w/app", "/w/docs"]);
    expect(tabs()[1]!.title).toBe("Terminal 2 — /w/docs");
    expect(shown().contains(document.activeElement)).toBe(true);
    void commands.run("workbench.action.terminal.new", "button");
    await settle();
    document.activeElement!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    await settle();
    expect(rows()).toHaveLength(0);
    expect(shells).toHaveLength(2);
  });

  it("with one folder opens there without asking", async () => {
    await open(["/w/app"]);
    await run("workbench.action.terminal.new");
    expect(document.querySelector(".quick-pick")).toBeNull();
    expect(shells.map((shell) => shell.cwd)).toEqual(["/w/app", "/w/app"]);
  });

  it("Ctrl+PageDown and Ctrl+PageUp inside the terminal change terminal, not file", async () => {
    await open();
    await run("workbench.action.terminal.new");
    await run("workbench.action.terminal.new");
    const ran: string[] = [];
    const original = commands.run.bind(commands);
    commands.run = (id, source) => (ran.push(id), original(id, source));
    const press = async (key: string, init: KeyboardEventInit = {}) => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code: key,
          ctrlKey: true,
          bubbles: true,
          cancelable: true,
          ...init,
        }),
      );
      await settle();
    };
    await press("PageDown"); // from the last one around to the first
    expect(selected()).toBe("Terminal 1");
    expect(shown().contains(document.activeElement)).toBe(true);
    await press("PageDown");
    expect(selected()).toBe("Terminal 2");
    await press("PageUp");
    await press("Tab", { shiftKey: true });
    expect(selected()).toBe("Terminal 3");
    expect(ran).toEqual([]);
    expect(shells.map((shell) => shell.typed)).toEqual(["", "", ""]);
    await press("PageUp", { ctrlKey: false });
    expect(shells[2]!.typed).toBe("<PageUp>");
  });

  it("Ctrl+Shift+W and Ctrl+Shift+O inside the terminal do not touch the project", async () => {
    await open(["/w/app"]);
    const ran: string[] = [];
    const original = commands.run.bind(commands);
    commands.run = async (id, source) => {
      ran.push(id);
      return source === "keyboard" ? true : original(id, source);
    };
    const press = async (on: EventTarget, key: string) => {
      const init = { key, code: `Key${key}`, ctrlKey: true, shiftKey: true };
      on.dispatchEvent(new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true }));
      await settle();
    };
    shown().screen.focus();
    const inside = document.activeElement!;
    expect(shown().contains(inside)).toBe(true);
    await press(inside, "W");
    await press(inside, "O");
    expect(ran).toEqual([]);
    expect(shells[0]!.typed).toBe("");
    // Nor on a terminal's tab, or in the find bar.
    await press(tabs()[0]!, "W");
    expect(ran).toEqual([]);
    await run("workbench.action.terminal.focusFind");
    ran.length = 0;
    const field = q<HTMLInputElement>(".terminal .find input")!;
    await press(field, "W");
    expect(ran).toEqual([]);
    // The same keys work elsewhere.
    await press(window, "W");
    await press(window, "O");
    expect(ran).toEqual([
      "workbench.action.closeAndOpenFolder",
      "workbench.action.files.openFolder",
    ]);
  });

  it("the commands rename the active terminal and move between terminals", async () => {
    await open();
    await run("workbench.action.terminal.new");
    await run("workbench.action.terminal.rename");
    const field = q<HTMLInputElement>("input.rename")!;
    expect(document.activeElement).toBe(field);
    field.value = "server";
    field.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    await settle();
    expect(names()).toEqual(["Terminal 1", "server"]);
    expect(logged).toContainEqual(["terminal.rename", {}]);
    await run("workbench.action.terminal.focusNext");
    expect(selected()).toBe("Terminal 1");
    await run("workbench.action.terminal.focusPrevious");
    expect(selected()).toBe("server");
  });
});

describe("the terminal's colors with the app's themes and palettes (CR-002)", () => {
  const HUE_NAMES = ["red", "yellow", "green", "cyan", "blue", "magenta"] as const;

  it("knows the palette's categories and the theme's tokens", () => {
    expect(PALETTE_CATEGORIES.map((name) => `--wb-syntax-c-${name}`)).toEqual(
      CATEGORY_IDS.map(categoryVariable),
    );
    const tokens = PALETTE_KEYS.filter((key) => key.startsWith("syntax")).map(cssVariable);
    expect(THEME_TOKENS.map((name) => `--wb-syntax-${name}`)).toEqual(tokens);
  });

  it.each(BUNDLED_THEMES.map((theme) => [theme.name, theme] as const))(
    "%s: red is red and green is green",
    (_name, theme) => {
      const vars = new Map(PALETTE_KEYS.map((key) => [cssVariable(key), theme.palette[key]]));
      const colors = terminalColors(theme.type, (name) => vars.get(name) ?? "");
      let fromTheme = 0;
      for (const name of HUE_NAMES) {
        if (colors[name] === ANSI[theme.type][name]) continue;
        fromTheme++;
        expect([...vars.values()]).toContain(colors[name]);
        expect(hueDistance(hueOf(colors[name])!, HUES[name]), name).toBeLessThanOrEqual(HUE_LIMIT);
      }
      expect(fromTheme).toBeGreaterThanOrEqual(2);
      expect(new Set(HUE_NAMES.map((name) => colors[name])).size).toBe(6);
    },
  );

  it("an open terminal follows a palette at once", async () => {
    target = document.createElement("div");
    document.body.appendChild(target);
    app = mount(Workbench, {
      target,
      props: { info, error: null, store: createLayoutStore(), log: () => {}, mac: false },
    });
    await painted();
    for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
    const host = q('[data-testid="terminal-host"]') as HTMLElement & {
      screen: { options: { theme: { green: string } } };
    };
    const before = host.screen.options.theme;
    const style = document.createElement("style");
    document.head.appendChild(style);
    style.textContent = ":root { --wb-syntax-c-string: #12a345; }";
    await vi.waitFor(() => expect(host.screen.options.theme.green).toBe("#12a345"));
    const during = host.screen.options.theme;
    // A style sheet that changes no color changes nothing in the terminal.
    const other = document.createElement("style");
    other.textContent = ".unrelated { top: 0; }";
    document.head.appendChild(other);
    await new Promise((r) => setTimeout(r, 10));
    expect(host.screen.options.theme).toBe(during);
    style.remove();
    other.remove();
    await vi.waitFor(() => expect(host.screen.options.theme).toEqual(before));
  });
});
