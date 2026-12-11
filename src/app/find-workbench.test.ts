// The find box in the mounted workbench (m1-editing-essentials, THINK decisions 4 and 6): keys,
// toggles, count, selection seeding, replace, read-only documents and texts.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { KEYMAP } from "../lib/commands/keymap";
import type { AppInfo, ReadResult } from "../lib/ipc/types";
import { setCurrentLocale } from "../lib/i18n/state.svelte";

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

const TEXT = "name = one\nName = two\nNAME = three\nother line\n";
const file: ReadResult = {
  text: TEXT,
  encoding: "UTF-8",
  hadBom: false,
  hadErrors: false,
  eol: "lf",
  mixedEol: false,
  isBinary: false,
  size: TEXT.length,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let events: [string, Record<string, unknown>][];
let content: [string, string, string][];
let docs: DocumentsStore;
let commands: CommandRegistry;
let read: () => unknown;

function render() {
  events = [];
  content = [];
  read = () => file;
  mockIPC((cmd) => {
    if (cmd === "plugin:log|log" || cmd === "set_dirty") return null;
    if (cmd === "get_log_info") throw { code: "Internal", message: "no log" };
    if (cmd === "read_file") return read();
    throw new Error(`unexpected ${cmd}`);
  });
  docs = createDocumentsStore();
  commands = createCommandRegistry();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: (event: string, fields?: Record<string, unknown>) => events.push([event, fields ?? {}]),
      mac: false,
      documents: docs,
      commands,
      content: (kind: string, source: string, text: string) => content.push([kind, source, text]),
    },
  });
  flushSync();
}

afterEach(() => {
  setCurrentLocale("en");
  if (app) unmount(app);
  app = null;
  target?.remove();
  clearMocks();
});

const q = (selector: string) => target.querySelector<HTMLElement>(selector);
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const view = () => EditorView.findFromDOM(q(".cm-editor")!)!;
const press = (init: KeyboardEventInit, on: EventTarget = window) => {
  on.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  flushSync();
};
const findInput = () => q('.find-widget input[aria-label="Find"]') as HTMLInputElement;
const replaceInput = () => q('.find-widget input[aria-label="Replace"]') as HTMLInputElement | null;
const count = () => q('[data-find="count"]')!.textContent!.trim();
const pressed = (option: string) => q(`[data-option="${option}"]`)!.getAttribute("aria-pressed");
const selected = () => {
  const { from, to } = view().state.selection.main;
  return view().state.sliceDoc(from, to);
};

function type(input: HTMLInputElement, value: string) {
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
}

async function open() {
  await docs.openPath("/d/config.txt");
  await settle();
}

async function openFind(init: KeyboardEventInit = { key: "f", code: "KeyF", ctrlKey: true }) {
  press(init);
  await settle();
}

describe("find box", () => {
  it("Ctrl+F opens it focused; typing selects the first match and counts; Enter and Shift+Enter move", async () => {
    render();
    await open();
    await openFind();
    expect(q(".find-widget")!.getAttribute("role")).toBe("dialog");
    expect(document.activeElement).toBe(findInput());
    type(findInput(), "name");
    await settle();
    expect(count()).toBe("1 of 3");
    expect(selected()).toBe("name");
    expect(target.querySelectorAll(".cm-find-match")).toHaveLength(3);
    expect(target.querySelectorAll(".cm-find-current")).toHaveLength(1);
    press({ key: "Enter" }, findInput());
    await settle();
    expect(count()).toBe("2 of 3");
    expect(selected()).toBe("Name");
    press({ key: "Enter", shiftKey: true }, findInput());
    await settle();
    expect(count()).toBe("1 of 3");
    // F3 / Shift+F3 from anywhere; wraps around.
    press({ key: "F3", code: "F3", shiftKey: true });
    await settle();
    expect(count()).toBe("3 of 3");
    press({ key: "F3", code: "F3" });
    await settle();
    expect(count()).toBe("1 of 3");
  });

  it("Alt+C, Alt+W and Alt+R toggle the options; an invalid regex shows a message", async () => {
    render();
    await open();
    await openFind();
    type(findInput(), "name");
    await settle();
    press({ key: "c", code: "KeyC", altKey: true });
    await settle();
    expect(pressed("caseSensitive")).toBe("true");
    expect(count()).toBe("1 of 1");
    press({ key: "c", code: "KeyC", altKey: true });
    press({ key: "w", code: "KeyW", altKey: true });
    await settle();
    expect(pressed("wholeWord")).toBe("true");
    expect(count()).toBe("1 of 3");
    press({ key: "r", code: "KeyR", altKey: true });
    type(findInput(), "na(");
    await settle();
    expect(q(".find-widget [role=alert]")!.textContent).toMatch(/^Invalid regular expression: /);
    expect(findInput().getAttribute("aria-invalid")).toBe("true");
    expect(count()).toBe("No results");
    type(findInput(), "^(\\w+) =");
    await settle();
    expect(q(".find-widget [role=alert]")).toBeNull();
    expect(count()).toBe("1 of 3");
  });

  it("a one-line selection fills Find; a multi-line one turns on Find in Selection", async () => {
    render();
    await open();
    view().dispatch({ selection: { anchor: 11, head: 15 } }); // "Name"
    await openFind();
    expect(findInput().value).toBe("Name");
    expect(pressed("inSelection")).toBe("false");
    press({ key: "Escape" }, findInput());
    await settle();
    view().dispatch({ selection: { anchor: 0, head: 21 } }); // lines 1-2
    await openFind();
    expect(pressed("inSelection")).toBe("true");
    type(findInput(), "name");
    await settle();
    expect(count()).toMatch(/of 2$/);
    expect(target.querySelector(".cm-find-scope")).not.toBeNull();
    press({ key: "l", code: "KeyL", altKey: true });
    await settle();
    expect(pressed("inSelection")).toBe("false");
    expect(count()).toMatch(/of 3$/);
  });

  it("Esc closes it, clears the highlights and gives the focus back to the editor", async () => {
    render();
    await open();
    await openFind();
    type(findInput(), "name");
    await settle();
    press({ key: "Escape" }, findInput());
    await settle();
    expect(q(".find-widget")).toBeNull();
    expect(target.querySelectorAll(".cm-find-match")).toHaveLength(0);
    expect(document.activeElement).toBe(q(".cm-content"));
    // Esc in the editor closes it too.
    await openFind();
    view().focus();
    press({ key: "Escape" }, q(".cm-content")!);
    await settle();
    expect(q(".find-widget")).toBeNull();
  });

  it("Ctrl+H shows Replace; Replace All with a regex group and preserve case, one undo step", async () => {
    render();
    await open();
    press({ key: "h", code: "KeyH", ctrlKey: true });
    await settle();
    expect(q(".expand")!.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement).toBe(replaceInput());
    q('[data-option="regexp"]')!.click();
    type(findInput(), "^(name)( =)");
    type(replaceInput()!, "key$2");
    q('[data-option="preserveCase"]')!.click();
    await settle();
    expect(pressed("preserveCase")).toBe("true");
    expect(count()).toMatch(/of 3$/);
    press({ key: "Enter", ctrlKey: true, altKey: true }, replaceInput()!);
    await settle();
    expect(view().state.doc.toString()).toBe("key = one\nKey = two\nKEY = three\nother line\n");
    expect(docs.current()!.dirty).toBe(true);
    expect(count()).toBe("No results");
    expect(events).toContainEqual(["find.replace", { all: true, count: 3 }]);
    expect(content.at(-1)).toEqual([
      "edit",
      "find",
      JSON.stringify({ search: "^(name)( =)", replace: "key$2" }),
    ]);
    undo(view());
    expect(view().state.doc.toString()).toBe(TEXT);
  });

  it("Enter in Replace replaces the current match and moves to the next", async () => {
    render();
    await open();
    press({ key: "h", code: "KeyH", ctrlKey: true });
    await settle();
    type(findInput(), "name");
    type(replaceInput()!, "id");
    await settle();
    expect(count()).toBe("1 of 3");
    press({ key: "Enter" }, replaceInput()!);
    await settle();
    expect(view().state.doc.toString().startsWith("id = one\nName")).toBe(true);
    expect(selected()).toBe("Name");
    expect(events).toContainEqual(["find.replace", { all: false, count: 1 }]);
  });

  it("logs the search (length and options, not the text) after a pause", async () => {
    render();
    await open();
    await openFind();
    type(findInput(), "name");
    await new Promise((r) => setTimeout(r, 900));
    expect(events).toContainEqual([
      "find.search",
      {
        length: 4,
        caseSensitive: false,
        wholeWord: false,
        regexp: false,
        inSelection: false,
        count: 3,
        capped: false,
      },
    ]);
  });

  it("a read-only document can be searched, not replaced", async () => {
    render();
    read = () => ({ ...file, isBinary: true });
    await open();
    press({ key: "h", code: "KeyH", ctrlKey: true });
    await settle();
    expect(q(".expand")!.hasAttribute("disabled")).toBe(true);
    expect(replaceInput()).toBeNull();
    type(findInput(), "name");
    await settle();
    expect(count()).toBe("1 of 3");
    expect(commands.enabled("editor.action.replaceAll")).toBe(false);
  });

  it("speaks Italian", async () => {
    render();
    setCurrentLocale("it");
    await open();
    await openFind();
    type(q(".find-widget input") as HTMLInputElement, "zzz");
    await settle();
    expect(count()).toBe("Nessun risultato");
    expect(q('[data-option="caseSensitive"]')!.title).toBe("Maiuscole/minuscole (Alt+C)");
    expect(q('[data-find="close"]')!.title).toBe("Chiudi (Esc)");
  });
});

describe("find keys", () => {
  const key = (command: string) => KEYMAP.find((entry) => entry.command === command);

  it("VS Code's keys; on macOS Cmd+G is Find Next and Go to Line moves to Ctrl+G", () => {
    expect(key("actions.find")).toMatchObject({ key: "ctrl+f", mac: "cmd+f" });
    expect(key("editor.action.startFindReplaceAction")).toMatchObject({
      key: "ctrl+h",
      mac: "cmd+alt+f",
    });
    expect(key("editor.action.nextMatchFindAction")).toMatchObject({ key: "f3", mac: "cmd+g" });
    expect(key("workbench.action.gotoLine")).toMatchObject({ key: "ctrl+g", mac: "ctrl+g" });
  });
});
