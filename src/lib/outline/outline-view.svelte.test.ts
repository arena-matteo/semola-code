import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { jsonLanguage } from "@codemirror/lang-json";
import OutlineView from "./OutlineView.svelte";
import { buildOutline } from "./model";
import type { OutlineSnapshot } from "./controller";
import type { OutlineNode } from "./nodes";

const TEXT = '{"server": {"host": "a", "port": 1}, "list": [1, 2], "name": "x"}';
const result = buildOutline("json", TEXT, jsonLanguage.parser.parse(TEXT));

function snap(over: Partial<OutlineSnapshot> = {}): OutlineSnapshot {
  return { status: "ready", key: "1", languageName: "JSON", result, active: [], ...over };
}

let app: Record<string, unknown> | null = null;
let target: HTMLElement;

function render(props: {
  snapshot: OutlineSnapshot;
  open?: boolean;
  followCursor?: boolean;
  onjump?: (node: OutlineNode, focus: boolean) => void;
  ontoggle?: () => void;
}) {
  target = document.createElement("div");
  target.style.height = "400px";
  document.body.append(target);
  const state = $state({
    open: true,
    followCursor: true,
    ontoggle: () => {},
    onjump: () => {},
    ...props,
  });
  app = mount(OutlineView, { target, props: state });
  flushSync();
  return state;
}

const labels = () =>
  [...target.querySelectorAll<HTMLElement>('[role="treeitem"] .label')].map((e) => e.textContent);
const row = (id: string) => target.querySelector<HTMLElement>(`[data-id="${id}"]`)!;
const tree = () => target.querySelector<HTMLElement>('[role="tree"]')!;
const key = (el: HTMLElement, k: string) => {
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));
  flushSync();
};

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target?.remove();
});

describe("outline view", () => {
  it("shows the top level expanded, with kind icons and details", () => {
    render({ snapshot: snap() });
    expect(labels()).toEqual(["server", "host", "port", "list", "0", "1", "name"]);
    expect(row("/server").getAttribute("aria-expanded")).toBe("true");
    expect(row("/list").getAttribute("aria-expanded")).toBe("true");
    expect(row("/server").querySelector(".detail")!.textContent).toBe("{2}");
    expect(row("/name").dataset.kind).toBe("key");
  });

  it("says why there is nothing to show", () => {
    const state = render({ snapshot: snap({ status: "large", result: null }) });
    expect(target.querySelector(".message")!.textContent).toBe("No outline for large files.");
    state.snapshot = snap({ status: "unsupported", languageName: "Python", result: null });
    flushSync();
    expect(target.querySelector(".message")!.textContent).toBe("No outline for Python.");
    state.snapshot = snap({ status: "none", result: null });
    flushSync();
    expect(target.querySelector(".message")!.textContent).toBe(
      "The active tab has no text to outline.",
    );
    state.snapshot = snap({ result: { ...result, nodes: [], count: 0 } });
    flushSync();
    expect(target.querySelector(".message")!.textContent).toBe(
      "No structure found in the document.",
    );
  });

  it("jumps on click (focus stays) and on Enter (focus to the editor); the twisty only toggles", () => {
    const onjump = vi.fn();
    render({ snapshot: snap(), onjump });
    row("/server/port").click();
    flushSync();
    expect(onjump).toHaveBeenLastCalledWith(expect.objectContaining({ id: "/server/port" }), false);
    key(tree(), "ArrowDown");
    key(tree(), "Enter");
    expect(onjump).toHaveBeenLastCalledWith(expect.objectContaining({ id: "/list" }), true);
    onjump.mockClear();
    row("/server").querySelector<HTMLElement>(".twisty")!.click();
    flushSync();
    expect(onjump).not.toHaveBeenCalled();
    expect(labels()).toEqual(["server", "list", "0", "1", "name"]);
  });

  it("filters by label or value, keeping parents; Escape clears", () => {
    render({ snapshot: snap() });
    const input = target.querySelector<HTMLInputElement>(".filter")!;
    input.value = "HOST";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(labels()).toEqual(["server", "host"]);
    expect(row("/server/host").classList.contains("match")).toBe(true);
    input.value = "zzz";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    expect(target.querySelector(".message")!.textContent).toBe("Nothing matches the filter.");
    key(input, "Escape");
    expect(input.value).toBe("");
    expect(labels()).toHaveLength(7);
  });

  it("follows the cursor: highlights the node and expands its parents; not when off", () => {
    const state = render({ snapshot: snap() });
    row("/server").querySelector<HTMLElement>(".twisty")!.click();
    flushSync();
    expect(labels()).not.toContain("host");
    state.snapshot = snap({ active: ["/server", "/server/host"] });
    flushSync();
    expect(labels()).toContain("host");
    expect(row("/server/host").classList.contains("selected")).toBe(true);
    state.followCursor = false;
    state.snapshot = snap({ active: ["/name"] });
    flushSync();
    expect(row("/name").classList.contains("selected")).toBe(false);
  });

  it("collapses all, and starts again expanded for another document", () => {
    const state = render({ snapshot: snap() });
    (app as unknown as { collapseAll: () => void }).collapseAll();
    flushSync();
    expect(labels()).toEqual(["server", "list", "name"]);
    state.snapshot = snap({ key: "2" });
    flushSync();
    expect(labels()).toHaveLength(7);
  });

  it("closes to its header and reports the toggle", () => {
    const ontoggle = vi.fn();
    const state = render({ snapshot: snap(), ontoggle });
    const title = target.querySelector<HTMLButtonElement>(".title")!;
    expect(title.getAttribute("aria-expanded")).toBe("true");
    title.click();
    expect(ontoggle).toHaveBeenCalled();
    state.open = false;
    flushSync();
    expect(target.querySelector('[role="tree"]')).toBeNull();
    expect(target.querySelector(".filter")).toBeNull();
  });

  it("says when the outline was cut", () => {
    render({ snapshot: snap({ result: { ...result, truncated: true, count: 20000 } }) });
    expect(target.querySelector(".truncated")!.textContent!.trim()).toBe(
      "Outline cut at 20000 nodes.",
    );
  });
});
