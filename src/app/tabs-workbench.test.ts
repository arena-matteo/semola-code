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
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let calls: [string, Record<string, unknown>][];
let answers: SaveChoice[];
let docs: DocumentsStore;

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
          encoding: "utf-8",
          hadBom: false,
          eol: "lf",
          isBinary: false,
          size: 30,
        };
      case "write_file":
        return { size: 30, mtime: 1 };
      case "confirm_save":
        return answers.shift() ?? "cancel";
      case "set_dirty":
        return null;
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  });
  docs = createDocumentsStore();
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
