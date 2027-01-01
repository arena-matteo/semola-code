// The drop-down drawn by the app (m1-title-bar, THINK decision 12): keyboard, mouse, ARIA, and no
// native <select> left in the components (its list would follow the desktop's colors).
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import Dropdown from "../lib/ui/Dropdown.svelte";

let app: Record<string, unknown> | null = null;
let outside: HTMLButtonElement | null = null;

afterEach(() => {
  if (app) unmount(app);
  app = null;
  outside?.remove();
  document.body.innerHTML = "";
});

const OPTIONS = [
  { value: "system", label: "System" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
  { value: "deep", label: "Deep" },
];

function setup(value = "light") {
  const onchange = vi.fn();
  const target = document.createElement("div");
  document.body.appendChild(target);
  outside = document.createElement("button");
  document.body.appendChild(outside);
  app = mount(Dropdown, {
    target,
    props: { id: "dd", options: OPTIONS, value, describedby: "help", onchange },
  });
  flushSync();
  const combo = document.getElementById("dd") as HTMLButtonElement;
  const key = (k: string, init: KeyboardEventInit = {}) => {
    combo.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, ...init }));
    flushSync();
  };
  const list = () => document.querySelector('[role="listbox"]');
  const active = () => document.getElementById(combo.getAttribute("aria-activedescendant") ?? "");
  return { combo, key, list, active, onchange };
}

describe("Dropdown", () => {
  it("is a closed combobox showing the current label", () => {
    const { combo, list } = setup();
    expect(combo.getAttribute("role")).toBe("combobox");
    expect(combo.getAttribute("aria-haspopup")).toBe("listbox");
    expect(combo.getAttribute("aria-expanded")).toBe("false");
    expect(combo.getAttribute("aria-describedby")).toBe("help");
    expect(combo.textContent!.trim()).toBe("Light");
    expect(list()).toBeNull();
  });

  it("opens on the current option and picks with the keyboard", () => {
    const { combo, key, list, active, onchange } = setup();
    combo.focus();
    key("ArrowDown");
    expect(combo.getAttribute("aria-expanded")).toBe("true");
    expect(list()!.getAttribute("aria-labelledby")).toBe("dd");
    expect(active()!.textContent!.trim()).toBe("Light");
    expect(active()!.getAttribute("aria-selected")).toBe("true");
    key("ArrowDown");
    expect(active()!.dataset.value).toBe("dark");
    key("End");
    expect(active()!.dataset.value).toBe("deep");
    key("Home");
    expect(active()!.dataset.value).toBe("system");
    key("ArrowUp");
    expect(active()!.dataset.value).toBe("system");
    key("Enter");
    expect(onchange).toHaveBeenCalledWith("system");
    expect(list()).toBeNull();
    expect(document.activeElement).toBe(combo);
  });

  it("jumps by letter, cycling among options with that letter", () => {
    const { key, active, onchange } = setup("system");
    key(" ");
    key("d");
    expect(active()!.dataset.value).toBe("dark");
    key("d");
    expect(active()!.dataset.value).toBe("deep");
    key("Escape");
    expect(onchange).not.toHaveBeenCalled();
    // Closed: a letter picks at once, as a native select does.
    key("l");
    expect(onchange).toHaveBeenCalledWith("light");
  });

  it("Esc and Tab close without picking; picking the current value changes nothing", () => {
    const { key, list, onchange } = setup();
    key("Enter");
    key("Escape");
    expect(list()).toBeNull();
    key("Enter");
    key("Tab");
    expect(list()).toBeNull();
    key("Enter");
    key("Enter");
    expect(onchange).not.toHaveBeenCalled();
  });

  it("works with the mouse; a click outside closes", () => {
    const { combo, list, onchange } = setup();
    combo.click();
    flushSync();
    document.querySelector<HTMLElement>('[data-value="dark"][role="option"]')!.click();
    flushSync();
    expect(onchange).toHaveBeenCalledWith("dark");
    combo.click();
    flushSync();
    expect(list()).not.toBeNull();
    outside!.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    flushSync();
    expect(list()).toBeNull();
    expect(onchange).toHaveBeenCalledTimes(1);
  });
});

describe("components", () => {
  // m1-syntax-palettes: nor a native color input (its dialog follows the desktop's colors).
  it("use no native <select> or color input", () => {
    const sources = import.meta.glob<string>("/src/**/*.svelte", {
      query: "?raw",
      import: "default",
      eager: true,
    });
    const offenders = Object.entries(sources)
      .filter(([, source]) =>
        /<select[\s>]|type=["']color["']/.test(source.replace(/<!--[\s\S]*?-->/g, "")),
      )
      .map(([file]) => file);
    expect(offenders).toEqual([]);
    expect(Object.keys(sources).length).toBeGreaterThan(10);
  });
});
