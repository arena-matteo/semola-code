// Tabs in the mounted workbench (m1-tabs-documents S3) with a fake backend: one EditorState per
// document (undo, selection and scroll kept across switches), the strip (dirty marker, close,
// middle click, preview, double click, keys) and the Save / Don't Save / Cancel question.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import { EditorSelection } from "@codemirror/state";
import { undo } from "@codemirror/commands";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { get } from "svelte/store";
import type { AppInfo, SaveChoice } from "../lib/ipc/types";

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
let calls: [string, Record<string, unknown>][];
let answers: SaveChoice[];
let docs: DocumentsStore;
let commands: CommandRegistry;

function render() {
  calls = [];
  answers = [];
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log" || cmd === "get_log_info") return null;
    calls.push([cmd, args]);
    switch (cmd) {
      case "read_file":
        return {
          text: `line 1 of ${String(args.path)}\nline 2\nline 3\n`,
          encoding: "UTF-8",
          hadBom: false,
          eol: "lf",
          isBinary: false,
          hadErrors: false,
          mixedEol: false,
          size: 30,
        };
      case "write_file":
        return { size: 30, mtime: 1 };
      case "confirm_save":
        return answers.shift() ?? "cancel";
      case "set_dirty":
        return null;
      case "pick_save_file":
        return "/w/saved.rs";
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  });
  docs = createDocumentsStore();
  commands = createCommandRegistry(() => undefined);
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: () => undefined,
      mac: false,
      documents: docs,
      content: () => undefined,
      commands,
    },
  });
  flushSync();
}

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target?.remove();
  clearMocks();
});

const q = <T extends HTMLElement = HTMLElement>(selector: string) =>
  target.querySelector<T>(selector);
const settle = async () => {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const view = () => EditorView.findFromDOM(q(".cm-editor")!)!;
const tabs = () => [
  ...target.querySelectorAll<HTMLButtonElement>('.editor-area [data-tab] [role="tab"]'),
];
const tabNames = () => tabs().map((tab) => tab.querySelector(".name")!.textContent);
const tabNamed = (name: string) => tabs().find((tab) => tab.textContent!.includes(name))!;
const closeOf = (name: string) => q<HTMLButtonElement>(`button.close[aria-label="Close ${name}"]`)!;
const type = (text: string) => {
  view().dispatch({ changes: { from: 0, insert: text }, userEvent: "input.type" });
  flushSync();
};

async function openThree() {
  render();
  for (const p of ["/w/a.txt", "/w/b.txt", "/w/c.txt"]) await docs.openPath(p);
  await settle();
}

describe("tabs in the workbench", () => {
  it("shows one tab per document, the active one selected, with the path as tooltip", async () => {
    await openThree();
    expect(tabNames()).toEqual(["a.txt", "b.txt", "c.txt"]);
    expect(tabNamed("c.txt").getAttribute("aria-selected")).toBe("true");
    expect(tabNamed("c.txt").tabIndex).toBe(0);
    expect(tabNamed("a.txt").tabIndex).toBe(-1);
    expect(tabNamed("a.txt").title).toBe("/w/a.txt");
    expect(view().state.doc.line(1).text).toBe("line 1 of /w/c.txt");
  });

  it("keeps each document's text, selection, undo history and scroll across switches", async () => {
    await openThree();
    const v = view();
    tabNamed("a.txt").click();
    flushSync();
    expect(view()).toBe(v); // one view, states swapped
    type("A-");
    v.dispatch({ selection: EditorSelection.single(5, 9) });
    const scrolls: unknown[] = [];
    const original = v.scrollSnapshot.bind(v);
    v.scrollSnapshot = () => {
      const effect = original();
      scrolls.push(effect);
      return effect;
    };
    tabNamed("b.txt").click();
    flushSync();
    expect(v.state.doc.line(1).text).toBe("line 1 of /w/b.txt");
    const restored: unknown[] = [];
    const dispatch = v.dispatch.bind(v);
    v.dispatch = ((...args: Parameters<EditorView["dispatch"]>) => {
      const spec = args[0] as { effects?: unknown };
      if (spec && "effects" in spec) restored.push(spec.effects);
      return dispatch(...args);
    }) as EditorView["dispatch"];
    tabNamed("a.txt").click();
    flushSync();
    expect(v.state.doc.line(1).text).toBe("A-line 1 of /w/a.txt");
    expect(v.state.selection.main).toMatchObject({ from: 5, to: 9 });
    expect(restored).toContain(scrolls[0]); // the snapshot taken when leaving a.txt
    undo(v);
    flushSync();
    expect(v.state.doc.line(1).text).toBe("line 1 of /w/a.txt");
    expect(tabNamed("a.txt").dataset.dirty).toBe("false");
  });

  it("shows the dirty marker per tab and asks Save / Don't Save / Cancel on close", async () => {
    await openThree();
    tabNamed("b.txt").click();
    flushSync();
    type("B");
    await settle();
    expect(tabNamed("b.txt").dataset.dirty).toBe("true");
    expect(tabNamed("b.txt").textContent).toContain("unsaved changes");
    expect([...target.querySelectorAll(".tab.dirty")].map((t) => t.textContent)).toEqual([
      expect.stringContaining("b.txt"),
    ]);
    answers = ["cancel"];
    closeOf("b.txt").click();
    await settle();
    expect(tabNames()).toEqual(["a.txt", "b.txt", "c.txt"]);
    answers = ["save"];
    closeOf("b.txt").click();
    await settle();
    expect(calls.find(([c]) => c === "write_file")![1]).toMatchObject({
      path: "/w/b.txt",
      text: "Bline 1 of /w/b.txt\nline 2\nline 3\n",
    });
    expect(tabNames()).toEqual(["a.txt", "c.txt"]);
    expect(tabNamed("c.txt").getAttribute("aria-selected")).toBe("true");
    expect(view().state.doc.line(1).text).toBe("line 1 of /w/c.txt");
  });

  it("middle click closes, double click keeps a preview, Delete closes the focused tab", async () => {
    render();
    await docs.openPath("/w/a.txt");
    await docs.openPath("/w/p.txt", { preview: true });
    await settle();
    const preview = () => q(".tab.preview");
    expect(preview()!.textContent).toContain("p.txt");
    tabNamed("p.txt").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    flushSync();
    expect(preview()).toBeNull();
    tabNamed("p.txt").dispatchEvent(new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    await settle();
    expect(tabNames()).toEqual(["a.txt"]);
    tabNamed("a.txt").focus();
    tabNamed("a.txt").dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", bubbles: true }));
    await settle();
    expect(tabNames()).toEqual([]);
    expect(q("#editor-tab-welcome")).not.toBeNull();
    expect(q(".cm-editor")).toBeNull();
  });

  it("arrow keys, Home and End move the focus; Enter activates", async () => {
    await openThree();
    const key = (k: string) =>
      (document.activeElement as HTMLElement).dispatchEvent(
        new KeyboardEvent("keydown", { key: k, bubbles: true }),
      );
    tabNamed("c.txt").focus();
    key("ArrowRight");
    expect(document.activeElement).toBe(tabNamed("a.txt"));
    key("ArrowLeft");
    expect(document.activeElement).toBe(tabNamed("c.txt"));
    key("Home");
    expect(document.activeElement).toBe(tabNamed("a.txt"));
    key("End");
    expect(document.activeElement).toBe(tabNamed("c.txt"));
    key("ArrowLeft");
    expect(tabNamed("c.txt").getAttribute("aria-selected")).toBe("true"); // focus only
    (document.activeElement as HTMLButtonElement).click(); // Enter or Space on a button
    flushSync();
    expect(tabNamed("b.txt").getAttribute("aria-selected")).toBe("true");
  });

  it("the Settings tab joins the strip and the editor keeps its states behind it", async () => {
    await openThree();
    type("C");
    q<HTMLButtonElement>('[data-view="settings"]')!.click();
    flushSync();
    expect(tabNames()).toEqual(["a.txt", "b.txt", "c.txt", "Settings"]);
    expect(q("#editor-panel-doc")!.hidden).toBe(true);
    expect(q("#editor-panel-settings")!.hidden).toBe(false);
    tabNamed("c.txt").click();
    flushSync();
    expect(q("#editor-panel-doc")!.hidden).toBe(false);
    expect(view().state.doc.line(1).text).toBe("Cline 1 of /w/c.txt");
  });
});

describe("tab commands, menu and drag", () => {
  const press = (init: KeyboardEventInit) =>
    window.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init }));
  const active = () => tabs().find((tab) => tab.getAttribute("aria-selected") === "true")!;
  const name = (tab: HTMLElement) => tab.querySelector(".name")!.textContent;

  it("Ctrl+PageDown/PageUp and Ctrl+Tab/Ctrl+Shift+Tab go through the tabs in order", async () => {
    await openThree();
    press({ key: "PageDown", code: "PageDown", ctrlKey: true });
    flushSync();
    expect(name(active())).toBe("a.txt");
    press({ key: "Tab", code: "Tab", ctrlKey: true });
    flushSync();
    expect(name(active())).toBe("b.txt");
    press({ key: "Tab", code: "Tab", ctrlKey: true, shiftKey: true });
    press({ key: "PageUp", code: "PageUp", ctrlKey: true });
    flushSync();
    expect(name(active())).toBe("c.txt");
    expect(view().state.doc.line(1).text).toBe("line 1 of /w/c.txt");
  });

  it("Ctrl+Shift+PageDown/PageUp move the active tab; Ctrl+W closes it", async () => {
    await openThree();
    press({ key: "PageUp", code: "PageUp", ctrlKey: true, shiftKey: true });
    flushSync();
    expect(tabNames()).toEqual(["a.txt", "c.txt", "b.txt"]);
    press({ key: "PageDown", code: "PageDown", ctrlKey: true, shiftKey: true });
    flushSync();
    expect(tabNames()).toEqual(["a.txt", "b.txt", "c.txt"]);
    const event = new KeyboardEvent("keydown", {
      key: "w",
      code: "KeyW",
      ctrlKey: true,
      cancelable: true,
    });
    window.dispatchEvent(event);
    await settle();
    expect(event.defaultPrevented).toBe(true);
    expect(tabNames()).toEqual(["a.txt", "b.txt"]);
    expect(name(active())).toBe("b.txt");
  });

  it("the commands are in the palette's registry, enabled only when they can run", async () => {
    render();
    const ids = [
      "workbench.action.closeActiveEditor",
      "workbench.action.closeOtherEditors",
      "workbench.action.closeAllEditors",
      "workbench.action.nextEditor",
      "workbench.action.previousEditor",
      "workbench.action.moveEditorLeft",
      "workbench.action.moveEditorRight",
      "workbench.action.keepEditor",
    ];
    for (const id of ids) {
      expect(commands.get(id)).toMatchObject({ category: "command.category.view" });
      expect(commands.enabled(id)).toBe(false);
    }
    await docs.openPath("/w/a.txt", { preview: true });
    expect(commands.enabled("workbench.action.closeActiveEditor")).toBe(true);
    expect(commands.enabled("workbench.action.keepEditor")).toBe(true);
    expect(commands.enabled("workbench.action.nextEditor")).toBe(false);
    await commands.run("workbench.action.keepEditor", "palette");
    expect(get(docs).current!.preview).toBe(false);
    await docs.openPath("/w/b.txt");
    await commands.run("workbench.action.closeOtherEditors", "palette");
    await settle();
    expect(tabNames()).toEqual(["b.txt"]);
    await commands.run("workbench.action.closeAllEditors", "palette");
    await settle();
    expect(tabNames()).toEqual([]);
  });

  it("the tab menu opens on right click or Shift+F10 and runs its actions", async () => {
    render();
    await docs.openPath("/w/a.txt");
    await docs.openPath("/w/b.txt");
    await docs.openPath("/w/p.txt", { preview: true });
    await settle();
    const menu = () => document.querySelector<HTMLElement>('[role="menu"]');
    const item = (action: string) =>
      document.querySelector<HTMLElement>(`[role="menuitem"][data-action="${action}"]`)!;
    tabNamed("a.txt").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 30, clientY: 20 }),
    );
    flushSync();
    expect(menu()!.getAttribute("aria-label")).toBe("Tab actions for a.txt");
    expect(document.activeElement).toBe(item("close"));
    expect(item("moveLeft").getAttribute("aria-disabled")).toBe("true");
    expect(document.querySelector('[data-action="keep"]')).toBeNull();
    item("moveRight").click();
    await settle();
    expect(menu()).toBeNull();
    expect(tabNames()).toEqual(["b.txt", "a.txt", "p.txt"]);
    expect(document.activeElement).toBe(tabNamed("a.txt"));
    // Keyboard: Shift+F10 on the preview tab, arrow down to Keep Open, Enter.
    tabNamed("p.txt").focus();
    tabNamed("p.txt").dispatchEvent(
      new KeyboardEvent("keydown", { key: "F10", shiftKey: true, bubbles: true, cancelable: true }),
    );
    flushSync();
    const keys = (key: string) =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
      );
    keys("End");
    expect(document.activeElement).toBe(item("keep"));
    keys("Enter");
    flushSync();
    expect(q(".tab.preview")).toBeNull();
    // Esc closes without running anything; Close Others from the menu.
    tabNamed("b.txt").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    flushSync();
    keys("Escape");
    flushSync();
    expect(menu()).toBeNull();
    expect(tabNames()).toEqual(["b.txt", "a.txt", "p.txt"]);
    tabNamed("b.txt").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    );
    flushSync();
    item("closeOthers").click();
    await settle();
    expect(tabNames()).toEqual(["b.txt"]);
  });

  it("drags a tab with the pointer past 4 px to a new place; Esc cancels", async () => {
    await openThree();
    // Lay the tabs out 100 px wide: a 0-100, b 100-200, c 200-300.
    for (const [i, el] of [...target.querySelectorAll<HTMLElement>("[data-tab]")].entries()) {
      el.getBoundingClientRect = () =>
        ({ left: i * 100, width: 100, right: i * 100 + 100, top: 0, bottom: 20 }) as DOMRect;
    }
    const pointer = (type: string, el: HTMLElement, clientX: number) =>
      el.dispatchEvent(new PointerEvent(type, { bubbles: true, button: 0, clientX, pointerId: 1 }));
    const a = tabNamed("a.txt");
    pointer("pointerdown", a, 50);
    pointer("pointermove", a, 52); // under the threshold
    flushSync();
    expect(q(".tab.dragging")).toBeNull();
    pointer("pointermove", a, 260);
    flushSync();
    expect(q(".tab.dragging")!.textContent).toContain("a.txt");
    expect(q(".tab.drop-end")!.textContent).toContain("c.txt");
    pointer("pointerup", a, 260);
    a.click(); // the click that ends a drag does not activate
    flushSync();
    expect(tabNames()).toEqual(["b.txt", "c.txt", "a.txt"]);
    expect(name(active())).toBe("c.txt");
    // Esc during a drag cancels it.
    const c = tabNamed("c.txt");
    pointer("pointerdown", c, 150);
    pointer("pointermove", c, 20);
    flushSync();
    expect(q(".tab.drop-before")!.textContent).toContain("b.txt");
    c.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    pointer("pointerup", c, 20);
    flushSync();
    expect(tabNames()).toEqual(["b.txt", "c.txt", "a.txt"]);
  });

  describe("icons (m1-file-icons)", () => {
    const icon = (name: string) => tabNamed(name).querySelector<HTMLElement>(".file-icon")!;

    it("a document's tab has its file's icon, the name keeps its color and its text", async () => {
      render();
      for (const p of ["/w/main.py", "/w/package.json", "/w/style.css"]) await docs.openPath(p);
      await settle();
      expect(icon("main.py").dataset.letters).toBe("Py");
      expect(icon("package.json").dataset.shape).toBe("box");
      expect(icon("style.css").dataset.shape).toBe("style");
      for (const tab of tabs()) {
        expect(tab.querySelector<HTMLElement>(".name")!.style.color).toBe("");
        expect(tab.querySelector(".file-icon")!.getAttribute("aria-hidden")).toBe("true");
      }
      expect(tabNamed("main.py").textContent!.trim()).toBe("main.py");
    });

    it("the Settings tab has no icon", async () => {
      await openThree();
      await commands.run("workbench.action.openSettings", "palette");
      await settle();
      expect(tabNamed("Settings").querySelector(".file-icon")).toBeNull();
      expect(tabNamed("a.txt").querySelector(".file-icon")).not.toBeNull();
    });

    it("follows the chosen language and Save As", async () => {
      render();
      const id = docs.newUntitled();
      await settle();
      expect(icon("Untitled-1").dataset.shape).toBe("file");
      docs.setLanguageOverride(id, "python");
      flushSync();
      expect(icon("Untitled-1").dataset.letters).toBe("Py");
      docs.setLanguageOverride(id, null);
      await docs.saveAs("fn main() {}\n");
      await settle();
      expect(icon("saved.rs").dataset.letters).toBe("Rs");
    });

    it("its colors can be read on the tabs and follow the theme", async () => {
      const root = document.documentElement.style;
      root.setProperty("--wb-tabs-bg", "#181818");
      root.setProperty("--wb-tab-active-bg", "#1f1f1f");
      root.setProperty("--wb-tab-text", "#cccccc");
      root.setProperty("--wb-syntax-type", "#4fc2b0");
      await openThree();
      const color = () => q(".strip .tabs")!.style.getPropertyValue("--file-type");
      expect(color()).toBe("#4fc2b0");
      root.setProperty("--wb-syntax-type", "#88ffcc");
      await settle();
      expect(color()).toBe("#88ffcc");
      document.documentElement.removeAttribute("style");
    });
  });
});
