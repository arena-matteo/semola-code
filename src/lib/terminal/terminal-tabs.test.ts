// The terminals' tabs alone (m1-terminal-panel CR-001, THINK r3 2 and 3): mouse, keyboard, menu.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import TerminalTabs from "./TerminalTabs.svelte";
import type { TerminalsState } from "./terminals";

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
const on = { onselect: vi.fn(), onclose: vi.fn(), onnew: vi.fn(), onrename: vi.fn() };

const entry = (key: number, number: number, cwd?: string, ended = false) => ({
  key,
  number,
  cwd,
  ended,
});

function render(terminals: TerminalsState) {
  app = mount(TerminalTabs, { target, props: { terminals, newKeys: "Ctrl+Shift+`", ...on } });
  flushSync();
}

beforeEach(() => {
  target = document.createElement("div");
  document.body.appendChild(target);
  Object.values(on).forEach((f) => f.mockReset());
});

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target.remove();
});

const three: TerminalsState = {
  list: [entry(4, 1, "/w/app"), entry(7, 2), entry(9, 3, "/w/docs", true)],
  active: 7,
};
const tabs = () => [...target.querySelectorAll<HTMLElement>('[role="tab"]')];
const press = (init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  document.activeElement!.dispatchEvent(event);
  flushSync();
  return event;
};

describe("TerminalTabs", () => {
  it("shows a tab per terminal, with its folder and whether its shell has ended", () => {
    render(three);
    expect(tabs().map((tab) => tab.querySelector(".name")!.textContent)).toEqual([
      "Terminal 1",
      "Terminal 2",
      "Terminal 3",
    ]);
    expect(tabs().map((tab) => tab.title)).toEqual([
      "Terminal 1 — /w/app",
      "Terminal 2 — home folder",
      "Terminal 3 — /w/docs",
    ]);
    expect(tabs().map((tab) => tab.getAttribute("aria-selected"))).toEqual([
      "false",
      "true",
      "false",
    ]);
    expect(tabs()[2]!.textContent).toContain("(ended)");
    expect(tabs()[0]!.textContent).not.toContain("(ended)");
  });

  it("selects with a click, closes with × and the middle button, opens with +", () => {
    render(three);
    tabs()[0]!.click();
    expect(on.onselect).toHaveBeenCalledWith(4);
    const close = target.querySelector<HTMLElement>('[data-terminal="9"] .close')!;
    expect(close.getAttribute("aria-label")).toBe("Close Terminal 3");
    close.click();
    tabs()[1]!.dispatchEvent(new MouseEvent("auxclick", { button: 1, bubbles: true }));
    tabs()[1]!.dispatchEvent(new MouseEvent("auxclick", { button: 2, bubbles: true }));
    expect(on.onclose.mock.calls).toEqual([[9], [7]]);
    const plus = target.querySelector<HTMLElement>(".new")!;
    expect(plus.title).toBe("New Terminal (Ctrl+Shift+`)");
    expect(plus.closest('[role="tablist"]')).toBeNull();
    plus.click();
    expect(on.onnew).toHaveBeenCalledOnce();
  });

  it("moves the focus with the arrows, Home and End, and closes with Delete", () => {
    render(three);
    tabs()[1]!.focus();
    press({ key: "ArrowRight" });
    expect(document.activeElement).toBe(tabs()[2]);
    press({ key: "ArrowRight" });
    expect(document.activeElement).toBe(tabs()[0]);
    press({ key: "ArrowLeft" });
    expect(document.activeElement).toBe(tabs()[2]);
    press({ key: "Home" });
    expect(document.activeElement).toBe(tabs()[0]);
    press({ key: "End" });
    expect(press({ key: "Delete" }).defaultPrevented).toBe(true);
    expect(on.onclose).toHaveBeenCalledWith(9);
    expect(on.onselect).not.toHaveBeenCalled();
    expect(press({ key: "a" }).defaultPrevented).toBe(false);
  });

  it("scrolls sideways with the mouse wheel when the tabs do not fit", () => {
    render(three);
    const strip = target.querySelector<HTMLElement>('[role="tablist"]')!;
    const wheel = (init: WheelEventInit) => {
      const event = new WheelEvent("wheel", { bubbles: true, cancelable: true, ...init });
      strip.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(wheel({ deltaY: 40 })).toBe(false); // they fit
    Object.defineProperty(strip, "scrollWidth", { value: 900 });
    Object.defineProperty(strip, "clientWidth", { value: 300 });
    expect(wheel({ deltaY: 40 })).toBe(true);
    expect(strip.scrollLeft).toBe(40);
    expect(wheel({ deltaX: 10, deltaY: 1 })).toBe(false); // a touchpad scrolls by itself
  });

  it("has a menu: right click, Shift+F10 or the Menu key", async () => {
    render(three);
    tabs()[0]!.focus();
    press({ key: "F10", shiftKey: true });
    const item = () =>
      [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
        (i) => i.textContent!.trim() === "Close",
      ) ?? null;
    item()!.click();
    flushSync();
    expect(on.onclose).toHaveBeenCalledWith(4);
    expect(item()).toBeNull();
    tabs()[2]!.dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    flushSync();
    expect(target.querySelector('[role="menu"]')!.getAttribute("aria-label")).toBe(
      "Menu of Terminal 3",
    );
  });

  it("renames with F2, a double click or the menu: Enter confirms, Esc and leaving do not", async () => {
    render({ ...three, list: [{ ...entry(4, 1, "/w"), name: "server" }, ...three.list.slice(1)] });
    const field = () => target.querySelector<HTMLInputElement>("input.rename");
    const turn = async () => {
      for (let i = 0; i < 4; i++) await Promise.resolve();
      flushSync();
    };
    expect(tabs()[0]!.textContent).toContain("server");
    tabs()[0]!.focus();
    press({ key: "F2" });
    expect(document.activeElement).toBe(field());
    expect(field()!.value).toBe("server");
    expect(field()!.maxLength).toBe(40);
    expect(field()!.getAttribute("aria-label")).toBe("New name of server");
    field()!.value = "api";
    press({ key: "Enter" });
    expect(on.onrename.mock.calls).toEqual([[4, "api"]]);
    expect(field()).toBeNull();
    await turn();
    expect(document.activeElement).toBe(tabs()[0]);

    tabs()[1]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    flushSync();
    expect(field()!.value).toBe("Terminal 2");
    field()!.value = "lost";
    press({ key: "Delete" }); // edits the name, does not close the tab
    press({ key: "Escape" });
    tabs()[1]!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    flushSync();
    field()!.value = "lost too";
    field()!.blur();
    flushSync();
    expect(field()).toBeNull();

    tabs()[2]!.focus();
    press({ key: "F10", shiftKey: true });
    target.querySelector<HTMLElement>('[role="menuitem"]')!.click(); // Rename…
    await turn();
    await turn();
    expect(field()!.value).toBe("Terminal 3");
    expect(document.activeElement).toBe(field());
    expect(on.onrename).toHaveBeenCalledTimes(1);
    expect(on.onclose).not.toHaveBeenCalled();
  });
});
