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
import { createTitleBarController, type TitleBarStyle } from "./title-bar-style";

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
    setDecorations: vi.fn(async () => undefined),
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

async function setup(mac = false, style = writable<TitleBarStyle>("custom")) {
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

  it("grants the main window only the controls the title bar needs", () => {
    expect(capability.windows).toEqual(["main"]);
    expect(capability.permissions).toEqual([
      "core:default",
      "log:default",
      "core:window:allow-start-dragging",
      "core:window:allow-minimize",
      "core:window:allow-toggle-maximize",
      "core:window:allow-close",
      "core:window:allow-set-decorations",
    ]);
  });
});

describe("window.titleBarStyle", () => {
  function controller(mac = false) {
    const win = fakeWindow();
    const events: [string, unknown][] = [];
    const bar = createTitleBarController({
      controls: win.controls,
      log: (name, fields) => events.push([name, fields]),
      mac,
    });
    return { win, events, bar };
  }

  it("native puts the system's decorations back at once, custom takes them away", () => {
    const { win, events, bar } = controller();
    bar.setSetting("custom");
    expect(win.controls.setDecorations).not.toHaveBeenCalled();
    bar.setPlatform("linux");
    expect(events).toEqual([["window.titleBar", { style: "custom", platform: "linux" }]]);
    bar.setSetting("native");
    expect(win.controls.setDecorations).toHaveBeenLastCalledWith(true);
    expect(bar.current()).toBe("native");
    bar.setSetting("bogus");
    expect(win.controls.setDecorations).toHaveBeenLastCalledWith(false);
    expect(bar.current()).toBe("custom");
    expect(events.slice(1)).toEqual([
      ["window.titleBar", { style: "native", platform: "linux" }],
      ["window.titleBar", { style: "custom", platform: "linux" }],
    ]);
  });

  it("native at start is applied before the platform is known, logged once it is", () => {
    const { win, events, bar } = controller();
    bar.setSetting("native");
    expect(win.controls.setDecorations).toHaveBeenCalledWith(true);
    expect(events).toEqual([]);
    bar.setPlatform("windows");
    bar.setPlatform("windows");
    expect(events).toEqual([["window.titleBar", { style: "native", platform: "windows" }]]);
  });

  it("has no effect on macOS", () => {
    const { win, bar } = controller(true);
    bar.setSetting("native");
    expect(bar.current()).toBe("custom");
    expect(win.controls.setDecorations).not.toHaveBeenCalled();
  });

  it("the workbench hides its bar and edge while native", async () => {
    const style = writable<TitleBarStyle>("custom");
    await setup(false, style);
    const bar = () => target!.querySelector('[data-testid="titlebar"]');
    expect(bar()).not.toBeNull();
    style.set("native");
    flushSync();
    expect(bar()).toBeNull();
    expect(target!.querySelector(".workbench")!.classList.contains("framed")).toBe(false);
    style.set("custom");
    flushSync();
    expect(bar()).not.toBeNull();
  });
});
