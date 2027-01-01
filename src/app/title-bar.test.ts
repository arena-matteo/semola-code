// The title bar drawn by the app (m1-title-bar, THINK decisions 1-5 and 7): in the mounted
// workbench with fake window controls, and the window's configuration.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry } from "../lib/commands/registry";
import { setCurrentLocale } from "../lib/i18n/state.svelte";
import type { AppInfo } from "../lib/ipc/types";
import type { WindowControls } from "../lib/ipc/window";
import { windowControls as tauriWindow } from "../lib/ipc/window";
import config from "../../src-tauri/tauri.conf.json";
import macConfig from "../../src-tauri/tauri.macos.conf.json";
import capability from "../../src-tauri/capabilities/default.json";
import { writable } from "svelte/store";
import { get } from "svelte/store";
import {
  createTitleBarController,
  parseTitleBarStyle,
  titleBarNext,
  titleBarStyle,
  type TitleBarStyle,
} from "./title-bar-style";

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
let target: HTMLElement | null = null;

function fakeWindow() {
  let resized: () => void = () => undefined;
  let focus: (focused: boolean) => void = () => undefined;
  const state = { maximized: false };
  const controls: WindowControls = {
    minimize: vi.fn(async () => undefined),
    toggleMaximize: vi.fn(async () => {
      state.maximized = !state.maximized;
      resized();
    }),
    close: vi.fn(async () => undefined),
    isMaximized: vi.fn(async () => state.maximized),
    isDecorated: vi.fn(async () => false),
    onResized: async (handler) => {
      resized = handler;
      return () => (resized = () => undefined);
    },
    onFocusChanged: async (handler) => {
      focus = handler;
      return () => (focus = () => undefined);
    },
  };
  return { controls, state, focus: (value: boolean) => focus(value) };
}

async function setup(
  mac = false,
  style = writable<TitleBarStyle>("custom"),
  next = writable<TitleBarStyle | null>(null),
) {
  setCurrentLocale("en");
  const win = fakeWindow();
  const events: [string, unknown][] = [];
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: (name: string, fields?: unknown) => void events.push([name, fields]),
      mac,
      documents: createDocumentsStore(),
      commands: createCommandRegistry(),
      content: () => undefined,
      windowControls: win.controls,
      titleBarStyle: style,
      titleBarNext: next,
    },
  });
  flushSync();
  await settle();
  const bar = target.querySelector<HTMLElement>('[data-testid="titlebar"]')!;
  const button = (label: string) => bar.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
  return { win, events, bar, button };
}

async function settle() {
  for (let i = 0; i < 3; i++) await Promise.resolve();
  flushSync();
}

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target?.remove();
  target = null;
  setCurrentLocale("en");
});

describe("title bar", () => {
  it("shows the title above the workbench, a drag region without the buttons", async () => {
    const { bar, button } = await setup();
    expect(bar.parentElement!.firstElementChild).toBe(bar);
    expect(bar.textContent).toContain("Semola Code");
    expect(bar.hasAttribute("data-tauri-drag-region")).toBe(true);
    expect(bar.querySelector(".title")!.hasAttribute("data-tauri-drag-region")).toBe(true);
    for (const label of ["Minimize", "Maximize", "Close"]) {
      expect(button(label)).not.toBeNull();
      expect(button(label)!.hasAttribute("data-tauri-drag-region")).toBe(false);
    }
    expect(bar.parentElement!.classList.contains("framed")).toBe(true);
  });

  it("the buttons control the window and are logged; maximize turns into restore", async () => {
    const { win, events, button, bar } = await setup();
    button("Minimize")!.click();
    expect(win.controls.minimize).toHaveBeenCalledOnce();
    button("Maximize")!.click();
    await settle();
    expect(win.controls.toggleMaximize).toHaveBeenCalledOnce();
    expect(button("Restore")).not.toBeNull();
    // Maximized: no window edge of our own.
    expect(bar.parentElement!.classList.contains("framed")).toBe(false);
    button("Restore")!.click();
    await settle();
    expect(button("Maximize")).not.toBeNull();
    button("Close")!.click();
    expect(win.controls.close).toHaveBeenCalledOnce();
    expect(events.filter(([name]) => name === "window.control")).toEqual([
      ["window.control", { action: "minimize" }],
      ["window.control", { action: "maximize" }],
      ["window.control", { action: "restore" }],
      ["window.control", { action: "close" }],
    ]);
  });

  it("dims the title when the window loses focus", async () => {
    const { win, bar } = await setup();
    win.focus(false);
    flushSync();
    expect(bar.classList.contains("blurred")).toBe(true);
    win.focus(true);
    flushSync();
    expect(bar.classList.contains("blurred")).toBe(false);
  });

  it("on macOS leaves the system's buttons alone", async () => {
    const { bar, button } = await setup(true);
    expect(bar.classList.contains("mac")).toBe(true);
    expect(button("Close")).toBeNull();
    expect(bar.parentElement!.classList.contains("framed")).toBe(false);
  });

  it("is translated", async () => {
    const { button } = await setup();
    setCurrentLocale("it");
    flushSync();
    expect(button("Riduci a icona")).not.toBeNull();
    expect(button("Ingrandisci")).not.toBeNull();
    expect(button("Chiudi")).not.toBeNull();
  });

  it("Tauri's controls do nothing outside Tauri", async () => {
    await expect(tauriWindow.minimize()).resolves.toBeUndefined();
    await expect(tauriWindow.isMaximized()).resolves.toBe(false);
    const off = await tauriWindow.onResized(() => undefined);
    expect(() => off()).not.toThrow();
  });
});

describe("window configuration", () => {
  it("has no system decorations, except the native buttons on macOS", () => {
    expect(config.app.windows[0]).toMatchObject({ label: "main", decorations: false });
    const [mac] = macConfig.app.windows;
    expect(mac).toMatchObject({
      label: "main",
      decorations: true,
      titleBarStyle: "Overlay",
      hiddenTitle: true,
    });
    // A platform file replaces the window list: the rest must match the main configuration.
    const without = (o: object, keys: string[]) =>
      Object.fromEntries(Object.entries(o).filter(([k]) => !keys.includes(k)));
    const own = ["decorations", "titleBarStyle", "hiddenTitle"];
    expect(without(mac!, own)).toEqual(without(config.app.windows[0]!, own));
  });

  it("grants the main window only what the page uses", () => {
    expect(capability.windows).toEqual(["main"]);
    expect(capability.permissions).toEqual([
      "core:event:allow-listen",
      "core:event:allow-unlisten",
      "log:default",
      "core:window:allow-is-maximized",
      "core:window:allow-is-decorated",
      "core:window:allow-start-dragging",
      "core:window:allow-internal-toggle-maximize",
      "core:window:allow-minimize",
      "core:window:allow-toggle-maximize",
      "core:window:allow-close",
    ]);
  });
});

describe("window.titleBarStyle", () => {
  function controller(mac = false) {
    const events: [string, unknown][] = [];
    const bar = createTitleBarController({
      log: (name, fields) => events.push([name, fields]),
      mac,
    });
    return { events, bar };
  }

  it("keeps the bar the window started with; a change waits for the next start", () => {
    const { events, bar } = controller();
    // The settings store gives its default before the file is read, then the file's value.
    bar.setSetting("custom");
    bar.setSetting("native");
    bar.setPlatform("linux");
    expect(events).toEqual([]);
    bar.setStart("native");
    expect(get(titleBarStyle)).toBe("native");
    expect(get(titleBarNext)).toBeNull();
    expect(events).toEqual([["window.titleBar", { style: "native", platform: "linux" }]]);
    bar.setSetting("custom");
    expect(bar.current()).toBe("native");
    expect(get(titleBarStyle)).toBe("native");
    expect(get(titleBarNext)).toBe("custom");
    // An invalid value is custom too: no change.
    bar.setSetting("bogus");
    // Back to the bar in use: nothing pending.
    bar.setSetting("native");
    expect(get(titleBarNext)).toBeNull();
    expect(events.slice(1)).toEqual([
      ["window.titleBar", { style: "native", next: "custom", platform: "linux" }],
      ["window.titleBar", { style: "native", next: "native", platform: "linux" }],
    ]);
    bar.setStart("custom");
    expect(bar.current()).toBe("native");
  });

  it("an invalid value is the app's bar, as in Rust; macOS is always the app's", () => {
    expect(parseTitleBarStyle("bogus", false)).toBe("custom");
    expect(parseTitleBarStyle("native", false)).toBe("native");
    expect(parseTitleBarStyle("native", true)).toBe("custom");
    const { bar } = controller(true);
    bar.setStart("native");
    expect(bar.current()).toBe("custom");
  });

  it("the workbench hides its bar and edge while native, and says when a change waits", async () => {
    const style = writable<TitleBarStyle>("custom");
    const next = writable<TitleBarStyle | null>(null);
    await setup(false, style, next);
    const bar = () => target!.querySelector('[data-testid="titlebar"]');
    expect(bar()).not.toBeNull();
    next.set("native");
    flushSync();
    expect(target!.textContent).toContain("The title bar changes at the next start");
    expect(bar()).not.toBeNull();
    style.set("native");
    flushSync();
    expect(bar()).toBeNull();
    expect(target!.querySelector(".workbench")!.classList.contains("framed")).toBe(false);
  });
});
