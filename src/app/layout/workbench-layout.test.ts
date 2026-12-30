import { afterEach, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import Workbench from "../Workbench.svelte";
import type { AppInfo } from "../../lib/ipc/types";
import { createLayoutStore, type LayoutStore } from "./store";

const portable: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: "/opt/semola/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let events: [string, unknown][];

function render(
  info: AppInfo | null = portable,
  error: string | null = null,
  mac = false,
): LayoutStore {
  const store = createLayoutStore();
  events = [];
  const log = (name: string, fields?: unknown) => events.push([name, fields]);
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, { target, props: { info, error, store, log, mac } });
  flushSync();
  return store;
}

const q = (selector: string) => target.querySelector<HTMLElement>(selector);
const separators = () => [...target.querySelectorAll<HTMLElement>('[role="separator"]')];

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target.remove();
});

describe("workbench layout", () => {
  it("shows the five regions and two accessible splitters", () => {
    render();
    expect(q('nav[aria-label="Activity bar"]')).not.toBeNull();
    expect(q('aside[aria-label="Side bar"]')).not.toBeNull();
    expect(q('main[aria-label="Editor"] [role="tablist"] [role="tab"]')?.textContent?.trim()).toBe(
      "Welcome",
    );
    expect(
      q('section[aria-label="Panel"] [role="tablist"]')?.querySelectorAll('[role="tab"]').length,
    ).toBe(3);
    expect(q('footer[aria-label="Status bar"]')).not.toBeNull();

    const [side, panel] = separators();
    expect(side.getAttribute("aria-orientation")).toBe("vertical");
    expect(side.getAttribute("aria-label")).toBe("Resize side bar");
    expect(side.getAttribute("aria-valuenow")).toBe("260");
    expect(side.getAttribute("aria-valuemin")).toBe("170");
    expect(side.getAttribute("aria-valuemax")).toBe("600");
    expect(side.tabIndex).toBe(0);
    expect(panel.getAttribute("aria-orientation")).toBe("horizontal");
    expect(panel.getAttribute("aria-valuenow")).toBe("220");
    expect(panel.hasAttribute("aria-valuemax")).toBe(false); // container size unknown in jsdom
    expect(q("aside")?.style.width).toBe("260px");
    expect(q("section")?.style.height).toBe("220px");
  });

  it("the activity bar toggles the side bar and switches views", () => {
    const store = render();
    const explorer = q('[data-view="explorer"]')!;
    expect(explorer.getAttribute("aria-pressed")).toBe("true");
    explorer.click();
    flushSync();
    expect(q("aside")).toBeNull();
    expect(separators()).toHaveLength(1);
    expect(explorer.getAttribute("aria-pressed")).toBe("false");
    q('[data-view="search"]')!.click();
    flushSync();
    expect(q("aside")?.dataset.view).toBe("search");
    expect(store.current()).toMatchObject({ sidebarVisible: true, activeView: "search" });
  });

  it("status-bar buttons and the panel close button toggle the regions", () => {
    render();
    q('[data-toggle="panel"]')!.click();
    flushSync();
    // Hidden: the panel stays mounted once the terminal was opened (m1-terminal-panel), hidden.
    expect(q("section:not(.hidden)")).toBeNull();
    expect(q('[data-toggle="panel"]')!.getAttribute("aria-pressed")).toBe("false");
    q('[data-toggle="panel"]')!.click();
    flushSync();
    q("section .close")!.click();
    flushSync();
    expect(q("section:not(.hidden)")).toBeNull();
    q('[data-toggle="sidebar"]')!.click();
    flushSync();
    expect(q("aside")).toBeNull();
    expect(q('[data-toggle="sidebar"]')!.title).toMatch(/^Toggle side bar \((Ctrl\+B|⌘B)\)$/);
  });

  it("panel tabs select their view", () => {
    render();
    const output = q("#panel-tab-output")!;
    output.click();
    flushSync();
    expect(output.getAttribute("aria-selected")).toBe("true");
    expect(q("#panel-tab-terminal")!.getAttribute("aria-selected")).toBe("false");
    expect(q("#panel-view")?.textContent).toContain("No output yet.");
  });

  it("splitters move with the keyboard within the limits and reset on double click", () => {
    const store = render();
    const [side, panel] = separators();
    const key = (el: HTMLElement, k: string, shiftKey = false) => {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true }));
      flushSync();
    };
    key(side, "ArrowRight");
    expect(side.getAttribute("aria-valuenow")).toBe("270");
    key(side, "ArrowLeft", true);
    expect(store.current().sidebarWidth).toBe(220);
    key(side, "Home");
    expect(store.current().sidebarWidth).toBe(170);
    key(side, "ArrowLeft");
    expect(store.current().sidebarWidth).toBe(170);
    key(side, "End");
    expect(store.current().sidebarWidth).toBe(600);
    side.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    flushSync();
    expect(store.current().sidebarWidth).toBe(260);
    key(panel, "ArrowUp");
    expect(store.current().panelHeight).toBe(230);
    key(panel, "ArrowDown", true);
    expect(store.current().panelHeight).toBe(180);
    key(side, "a");
    expect(store.current().sidebarWidth).toBe(260);
  });

  it("splitters follow a pointer drag", () => {
    const store = render();
    const [side, panel] = separators();
    const pointer = (el: HTMLElement, type: string, clientX: number, clientY: number) => {
      el.dispatchEvent(new PointerEvent(type, { clientX, clientY, button: 0, bubbles: true }));
      flushSync();
    };
    pointer(side, "pointerdown", 300, 0);
    pointer(side, "pointermove", 340, 0);
    expect(store.current().sidebarWidth).toBe(300);
    pointer(side, "pointerup", 340, 0);
    pointer(side, "pointermove", 500, 0);
    expect(store.current().sidebarWidth).toBe(300); // no drag after release
    pointer(panel, "pointerdown", 0, 500);
    pointer(panel, "pointermove", 0, 450); // up: the panel grows
    expect(store.current().panelHeight).toBe(270);
    pointer(panel, "pointerup", 0, 450);
  });

  it("shows the data directory, its portability and warnings", () => {
    render({
      ...portable,
      dataDir: "/home/u/.config/semola-code",
      dataDirIsPortable: false,
      dataDirWarnings: ["Not portable: settings are stored in /home/u/.config/semola-code"],
      nativeQuestions: true,
    });
    expect(q("main .data-dir")?.textContent).toBe("Data directory: /home/u/.config/semola-code");
    expect(q('main [role="status"]')?.textContent).toContain("Not portable: settings");
    const item = q('[data-item="portability"]')!;
    expect(item.textContent).toContain("Not portable");
    expect(item.classList.contains("warn")).toBe(true);
    expect(item.title).toContain("Data directory: /home/u/.config/semola-code");
  });

  it("shows an app-info error and no portability item", () => {
    render(null, "Internal: boom");
    expect(q('main [role="alert"]')?.textContent).toBe("Could not read app info: Internal: boom");
    expect(q('[data-item="portability"]')).toBeNull();
    expect(q('footer[aria-label="Status bar"]')).not.toBeNull();
  });

  it("Ctrl+B and Ctrl+J toggle the regions from anywhere and log it", () => {
    const store = render();
    const press = (init: KeyboardEventInit) => {
      const e = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
      document.body.dispatchEvent(e);
      flushSync();
      return e;
    };
    expect(press({ key: "b", ctrlKey: true }).defaultPrevented).toBe(true);
    expect(q("aside")).toBeNull();
    press({ key: "j", ctrlKey: true });
    expect(q("section:not(.hidden)")).toBeNull();
    const other = press({ key: "k", ctrlKey: true });
    expect(other.defaultPrevented).toBe(false);
    press({ key: "b", ctrlKey: true });
    expect(store.current()).toMatchObject({ sidebarVisible: true, panelVisible: false });
    expect(events).toEqual([
      ["layout.toggle", { region: "sidebar", visible: false, via: "keyboard" }],
      ["layout.toggle", { region: "panel", visible: false, via: "keyboard" }],
      ["layout.toggle", { region: "sidebar", visible: true, via: "keyboard" }],
    ]);
  });

  it("uses Cmd on macOS, in shortcuts and titles", () => {
    const store = render(portable, null, true);
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }),
    );
    flushSync();
    expect(store.current().sidebarVisible).toBe(true);
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "b", metaKey: true, bubbles: true }),
    );
    flushSync();
    expect(store.current().sidebarVisible).toBe(false);
    expect(q('[data-toggle="panel"]')!.title).toBe("Toggle panel (⌘J)");
  });

  it("logs one resize per gesture, not per pointer move", () => {
    render();
    const [side] = separators();
    for (const [type, x] of [
      ["pointerdown", 300],
      ["pointermove", 310],
      ["pointermove", 320],
      ["pointerup", 320],
    ] as const) {
      side.dispatchEvent(new PointerEvent(type, { clientX: x, button: 0, bubbles: true }));
      flushSync();
    }
    side.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    side.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    flushSync();
    expect(events).toEqual([
      ["layout.resize", { region: "sidebar", size: 280 }],
      ["layout.resize", { region: "sidebar", size: 270 }],
      ["layout.resize", { region: "sidebar", size: 260 }],
    ]);
  });

  it("stops listening to shortcuts once unmounted", () => {
    const store = render();
    unmount(app!);
    app = null;
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "b", ctrlKey: true, bubbles: true }),
    );
    expect(store.current().sidebarVisible).toBe(true);
  });

  it("Xcode-like details: tinted activity icons and a colored portability dot", () => {
    render();
    expect(q('[data-view="explorer"]')!.style.getPropertyValue("--tint")).toBe(
      "var(--wb-icon-explorer)",
    );
    expect(q('[data-view="search"]')!.style.getPropertyValue("--tint")).toBe(
      "var(--wb-icon-search)",
    );
    expect(q('[data-view="outline"]')!.style.getPropertyValue("--tint")).toBe(
      "var(--wb-icon-outline)",
    );
    const item = q('[data-item="portability"]')!;
    expect(item.querySelector(".dot")).not.toBeNull();
    expect(item.classList.contains("not-portable")).toBe(false);
    unmount(app!);
    target.remove();
    render({ ...portable, dataDirIsPortable: false });
    expect(q('[data-item="portability"]')!.classList.contains("not-portable")).toBe(true);
  });
});
