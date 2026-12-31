// Untitled documents in the mounted workbench (m1-untitled-files, THINK decisions 2, 4, 5 and 7):
// New Untitled File from the keyboard, the + after the tabs and Welcome, with the real editor and a
// fake back end.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import type { AppInfo } from "../lib/ipc/types";

beforeAll(() => {
  // jsdom has no layout: CodeMirror only needs these to exist.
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
let docs: DocumentsStore;
let commands: CommandRegistry;
let calls: [string, Record<string, unknown>][];
let logged: [string, unknown][];
let typed: [string, string][];
/** The Save As dialog's answer. */
let picked: string | null | Promise<string | null>;
/** The answer to Save / Don't Save / Cancel. */
let choice: "save" | "discard" | "cancel";
/** Set: every write fails with this code. */
let writeError: string | null;

function render(mac = false) {
  calls = [];
  logged = [];
  typed = [];
  picked = null;
  choice = "cancel";
  writeError = null;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log" || cmd.startsWith("plugin:event|")) return null;
    calls.push([cmd, args]);
    switch (cmd) {
      case "confirm_save":
        return choice;
      case "write_file":
        if (writeError) throw { code: writeError, message: "refused" };
        return { size: String(args.text).length, mtime: 1 };
      case "read_settings":
        return {};
      case "pick_save_file":
        return picked;
      case "set_dirty":
        return null;
      case "set_watched":
        return { roots: 0, files: 0, ignored: 0, polled: 0 };
      case "get_log_info":
        throw { code: "Internal", message: "no log" };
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
      log: (name: string, fields: unknown) => void logged.push([name, fields]),
      mac,
      documents: docs,
      commands,
      content: (_kind: string, source: string, text: string) => void typed.push([source, text]),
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

const q = (selector: string) => target.querySelector<HTMLElement>(selector);
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const press = async (init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  window.dispatchEvent(event);
  await settle();
  return event;
};
const view = () => EditorView.findFromDOM(q(".cm-editor")!)!;
const type = async (text: string) => {
  view().dispatch({ changes: { from: view().state.doc.length, insert: text } });
  await settle();
};
const sent = (cmd: string) => calls.filter(([c]) => c === cmd).map(([, args]) => args);
const activeTab = () => q('[role="tab"][aria-selected="true"]')!;

/** New File in Welcome. */
const NEW_FILE = '.content [data-start="workbench.action.files.newUntitledFile"]';

describe("New Untitled File", () => {
  it("opens from Ctrl+N, or Cmd+N on macOS, ready to type in", async () => {
    render();
    const event = await press({ key: "n", ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(activeTab().textContent).toContain("Untitled-1");
    expect(activeTab().title).toBe("Untitled-1");
    expect(view().hasFocus || q(".cm-content") === document.activeElement).toBe(true);
    expect(logged).toContainEqual(["file.new", { source: "keyboard" }]);
    await unmount(app!);
    target.remove();
    render(true);
    await press({ key: "n", metaKey: true });
    expect(docs.current()!.name).toBe("Untitled-1");
  });

  it("opens from Welcome and from the + beside the tab list", async () => {
    render();
    expect(q(NEW_FILE)!.textContent).toContain("Ctrl+N");
    q(NEW_FILE)!.click();
    await settle();
    const plus = q(".strip > .new")!;
    expect(plus.getAttribute("aria-label")).toBe("New Untitled File (Ctrl+N)");
    expect(plus.closest('[role="tablist"]')).toBeNull();
    plus.click();
    await settle();
    expect(activeTab().textContent).toContain("Untitled-2");
    expect(q(".cm-content")).toBe(document.activeElement);
    expect(logged.filter(([name]) => name === "file.new")).toEqual([
      ["file.new", { source: "button" }],
      ["file.new", { source: "button" }],
    ]);
  });

  it("is a command of the File category, always enabled", () => {
    render();
    expect(commands.get("workbench.action.files.newUntitledFile")).toMatchObject({
      title: "command.workbench.action.files.newUntitledFile",
      category: "command.category.file",
    });
    expect(commands.enabled("workbench.action.files.newUntitledFile")).toBe(true);
  });
});

describe("an untitled document in the workbench", () => {
  it("is not watched, and offers no save-format command", async () => {
    render();
    await press({ key: "n", ctrlKey: true });
    await type("x");
    expect(sent("set_watched").every((args) => (args.files as string[]).length === 0)).toBe(true);
    expect(commands.enabled("files.saveFormat.resetFile")).toBe(false);
  });

  it("offers only Save with Encoding", async () => {
    render();
    await press({ key: "n", ctrlKey: true });
    void commands.run("workbench.action.editor.changeEncoding", "palette");
    await settle();
    const rows = [...document.querySelectorAll('[role="option"]')].map((r) => r.textContent);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toContain("Save with Encoding");
  });

  it("gives the activity log one batch per document, by name, then by path", async () => {
    render();
    await press({ key: "n", ctrlKey: true });
    await type("first");
    await press({ key: "n", ctrlKey: true });
    await type("second");
    picked = "/w/second";
    await press({ key: "s", ctrlKey: true });
    await type("!");
    await press({ key: "s", ctrlKey: true });
    const inserts = typed.map(([source, text]) => [
      source,
      (JSON.parse(text) as { insert: string }[]).map((c) => c.insert).join(""),
    ]);
    expect(inserts).toEqual([
      ["Untitled-1", "first"],
      ["Untitled-2", "second"],
      ["/w/second", "!"],
    ]);
  });

  it("shows no save-format bar right after its first save", async () => {
    render();
    await press({ key: "n", ctrlKey: true });
    await type('{"a": 1}');
    picked = "/w/data"; // the user removed the proposed extension
    await press({ key: "s", ctrlKey: true });
    expect(docs.current()).toMatchObject({ path: "/w/data", dirty: false });
    expect(q('[data-notice="save-format"]')).toBeNull();
  });
});

describe("an untitled document from start to end", () => {
  const names = () => sent("pick_save_file").map((args) => args.suggestedName);
  const written = () => sent("write_file").map((args) => [args.path, args.text]);
  const tabs = () =>
    [...target.querySelectorAll('.editor-area [role="tab"]')].map((tab) =>
      tab.querySelector(".name")?.textContent?.trim(),
    );
  const modified = () => activeTab().dataset.dirty === "true";
  const language = () => q('[data-item="language"]')!.textContent!.trim();
  const pause = () => new Promise((r) => setTimeout(r, 350)).then(settle);
  const startTyping = async (text: string) => {
    await press({ key: "n", ctrlKey: true });
    await type(text);
  };

  it("Ctrl+N, JSON, Ctrl+S: the dialog proposes Untitled-1.json and the tab becomes the file", async () => {
    render();
    await press({ key: "n", ctrlKey: true });
    expect(language()).toBe("Plain Text");
    expect(modified()).toBe(false);
    await type('{"a": 1');
    await pause();
    expect(language()).toBe("Plain Text");
    await type("}");
    await pause();
    expect(language()).toBe("JSON");
    expect(modified()).toBe(true);
    const before = { view: view(), id: docs.current()!.id };
    picked = "/w/config.json";
    await press({ key: "s", ctrlKey: true });
    expect(names()).toEqual(["Untitled-1.json"]);
    expect(written()).toEqual([["/w/config.json", '{"a": 1}']]);
    expect(tabs()).toEqual(["config.json"]);
    expect(activeTab().title).toBe("/w/config.json");
    expect(modified()).toBe(false);
    // The same editor and document: the cursor and the undo history stay.
    expect(view()).toBe(before.view);
    expect(docs.current()!.id).toBe(before.id);
    // Now a file like the others: watched, and saved without asking.
    expect(sent("set_watched").at(-1)!.files).toEqual(["/w/config.json"]);
    await type("\n");
    await press({ key: "s", ctrlKey: true });
    expect(names()).toHaveLength(1);
    expect(written().at(-1)).toEqual(["/w/config.json", '{"a": 1}\n']);
  });

  it("text typed while the dialog is open is saved too", async () => {
    render();
    await startTyping("one");
    let answer!: (path: string | null) => void;
    picked = new Promise((resolve) => (answer = resolve));
    await press({ key: "s", ctrlKey: true });
    await press({ key: "s", ctrlKey: true });
    expect(names()).toHaveLength(1);
    await type(" two");
    answer("/w/a.txt");
    await settle();
    expect(written()).toEqual([["/w/a.txt", "one two"]]);
    expect(modified()).toBe(false);
  });

  it("a cancelled dialog and a failed write leave the tab and its text", async () => {
    render();
    await startTyping("keep me");
    await press({ key: "s", ctrlKey: true });
    expect(written()).toEqual([]);
    picked = "/w/a.txt";
    writeError = "PermissionDenied";
    await press({ key: "s", ctrlKey: true });
    expect(q('.banner[role="alert"]')!.textContent).toContain("Could not save a.txt");
    expect(tabs()).toEqual(["Untitled-1"]);
    expect(modified()).toBe(true);
    expect(view().state.doc.toString()).toBe("keep me");
    writeError = null;
    await press({ key: "s", ctrlKey: true });
    expect(tabs()).toEqual(["a.txt"]);
    expect(q('.banner[role="alert"]')).toBeNull();
  });

  it("closing with text: Cancel, Save with the dialog cancelled, Save, Don't Save", async () => {
    render();
    const close = () => press({ key: "w", ctrlKey: true });
    await startTyping("text");
    await close();
    choice = "save";
    await close();
    expect(sent("confirm_save")).toHaveLength(2);
    expect(tabs()).toEqual(["Untitled-1"]);
    expect(view().state.doc.toString()).toBe("text");
    picked = "/w/a.txt";
    await close();
    expect(written()).toEqual([["/w/a.txt", "text"]]);
    expect(q(NEW_FILE)).not.toBeNull(); // Welcome again
    await startTyping("drop");
    choice = "discard";
    await close();
    expect(written()).toHaveLength(1);
    expect(q(NEW_FILE)).not.toBeNull();
    // An empty one closes without a question.
    await press({ key: "n", ctrlKey: true });
    await close();
    expect(sent("confirm_save")).toHaveLength(4);
  });

  it("Close All stops at Cancel; the app's close question names the untitled document", async () => {
    render();
    await startTyping("one");
    expect(sent("set_dirty").at(-1)).toMatchObject({
      dirty: true,
      prompt: { message: "Untitled-1 has unsaved changes. Discard them?" },
    });
    await startTyping("two");
    expect(sent("set_dirty").at(-1)).toMatchObject({
      prompt: { message: "2 files have unsaved changes. Discard them?" },
    });
    await commands.run("workbench.action.closeAllEditors", "palette");
    await settle();
    expect(tabs()).toEqual(["Untitled-1", "Untitled-2"]);
  });

  it("each untitled tab keeps its own text", async () => {
    render();
    await startTyping("one");
    await startTyping("two");
    (target.querySelector('.editor-area [role="tab"]') as HTMLElement).click();
    await settle();
    expect(view().state.doc.toString()).toBe("one");
    picked = "/w/one.txt";
    await press({ key: "s", ctrlKey: true });
    expect(written()).toEqual([["/w/one.txt", "one"]]);
    expect(tabs()).toEqual(["one.txt", "Untitled-2"]);
  });
});
