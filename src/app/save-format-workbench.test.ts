// Suggest save format in the mounted workbench (m1-suggest-save-format, THINK decision 6): the bar
// after Ctrl+S with the real editor and detection, Rename through rename_file (and the Replace
// question), Keep, Never and Undo kept in save-format.json, the commands that turn suggestions on
// again, Save As pre-filled, and no bar where the language is not decided confidently.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import type { AppInfo, ReadResult } from "../lib/ipc/types";
import { suggestSaveFormat } from "../lib/editor/save-format";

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

const read = (text: string): ReadResult => ({
  text,
  encoding: "UTF-8",
  hadBom: false,
  eol: "lf",
  isBinary: false,
  hadErrors: false,
  mixedEol: false,
  size: text.length,
});

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let docs: DocumentsStore;
let commands: CommandRegistry;
/** The fake disk: path → text. */
let disk: Map<string, string>;
/** save-format.json as written. */
let saved: unknown;
let calls: [string, Record<string, unknown>][];
let picked: string | null;

function render(neverFile: unknown = {}) {
  disk = new Map();
  saved = neverFile;
  calls = [];
  picked = null;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log" || cmd.startsWith("plugin:event|")) return null;
    calls.push([cmd, args]);
    switch (cmd) {
      case "read_file":
        return read(disk.get(String(args.path)) ?? "");
      case "write_file":
        disk.set(String(args.path), String(args.text));
        return { size: String(args.text).length, mtime: 1 };
      case "rename_file": {
        const from = String(args.path);
        const to = from.slice(0, from.lastIndexOf("/") + 1) + String(args.newName);
        if (disk.has(to) && !args.replace) throw { code: "Exists", message: "taken", path: to };
        disk.set(to, disk.get(from) ?? "");
        disk.delete(from);
        return to;
      }
      case "read_settings":
        if (args.file === "save-format.json") return saved;
        return {};
      case "write_settings":
        if (args.file === "save-format.json") saved = args.json;
        return null;
      case "pick_save_file":
        return picked;
      case "set_dirty":
      case "set_watched":
        return cmd === "set_watched" ? { roots: 0, files: 0, ignored: 0, polled: 0 } : null;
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
      log: () => undefined,
      mac: false,
      documents: docs,
      commands,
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
  suggestSaveFormat.set(true);
});

const q = (selector: string) => target.querySelector<HTMLElement>(selector);
const settle = async () => {
  for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const bar = () => q('[data-notice="save-format"]');
const save = async () => {
  window.dispatchEvent(
    new KeyboardEvent("keydown", { key: "s", ctrlKey: true, bubbles: true, cancelable: true }),
  );
  await settle();
};
const click = async (selector: string) => {
  q(selector)!.click();
  await settle();
};
const answer = async (id: string) => {
  q(`[role="alertdialog"] [data-answer="${id}"]`)!.click();
  await settle();
};

async function open(path: string, text: string) {
  disk.set(path, text);
  await docs.openPath(path);
  await settle();
}

describe("suggest save format in the workbench", () => {
  it("a file without extension with JSON: the bar after Ctrl+S, Rename renames it", async () => {
    render();
    await open("/w/data", '{"a": 1}\n');
    expect(bar()).toBeNull();
    await save();
    expect(bar()!.querySelector(".message")!.textContent!.trim()).toBe(
      "Looks like JSON. Rename data to data.json?",
    );
    await click('[data-notice="save-format"] .rename');
    expect(bar()).toBeNull();
    expect(docs.current()).toMatchObject({ path: "/w/data.json", name: "data.json" });
    expect([...disk.keys()]).toEqual(["/w/data.json"]);
    expect(q('[role="tab"][aria-selected="true"]')!.textContent).toContain("data.json");
    // Saved again under the new name: nothing to suggest.
    await save();
    expect(bar()).toBeNull();
  });

  it("a file created empty, filled by typing and saved: the bar without reopening it", async () => {
    render();
    await open("/w/data", "");
    const view = EditorView.findFromDOM(q(".cm-editor")!)!;
    view.dispatch({ changes: { from: 0, insert: '{"a": 1}' } });
    await save();
    expect(disk.get("/w/data")).toBe('{"a": 1}');
    expect(bar()!.textContent).toContain("Looks like JSON. Rename data to data.json?");
    await click('[data-notice="save-format"] .rename');
    expect([...disk.keys()]).toEqual(["/w/data.json"]);
  });

  it("a taken name asks to replace: Cancel keeps both files, Replace renames over it", async () => {
    render();
    disk.set("/w/data.json", "old");
    await open("/w/data", '{"a": 1}\n');
    await save();
    await click('[data-notice="save-format"] .rename');
    expect(q('[role="alertdialog"]')!.textContent).toContain(
      "data.json already exists in this folder. Replace it?",
    );
    await answer("cancel");
    expect(docs.current()!.path).toBe("/w/data");
    expect(bar()).not.toBeNull();
    await click('[data-notice="save-format"] .rename');
    await answer("replace");
    expect(docs.current()!.path).toBe("/w/data.json");
    expect(disk.get("/w/data.json")).toBe('{"a": 1}\n');
    expect(calls.filter(([c]) => c === "rename_file").map(([, a]) => a.replace)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it("a .txt set to JSON for this session: Keep hides it until the app closes", async () => {
    render();
    await open("/w/notes.txt", '{"a": 1}\n');
    await save();
    expect(bar()).toBeNull();
    docs.setLanguageOverride(docs.current()!.id, "json");
    await save();
    expect(bar()!.textContent).toContain("Rename notes.txt to notes.json?");
    await click('[data-notice="save-format"] .keep');
    expect(bar()).toBeNull();
    await save();
    expect(bar()).toBeNull();
    expect(docs.current()!.path).toBe("/w/notes.txt");
  });

  it("Never is kept in save-format.json; Undo, and the commands turn it on again", async () => {
    render();
    await open("/w/data", '{"a": 1}\n');
    await save();
    await click('[data-notice="save-format"] .never');
    expect(bar()!.textContent).toContain("Rename suggestions are off for data.");
    expect(saved).toEqual({ version: 1, never: ["/w/data"] });
    await click('[data-notice="save-format"] .undo');
    expect(bar()!.textContent).toContain("Rename data to data.json?");
    expect(saved).toEqual({ version: 1, never: [] });
    await click('[data-notice="save-format"] .never');
    await save();
    expect(bar()).toBeNull();
    expect(commands.get("files.saveFormat.resetFile")!.when?.()).toBe(true);
    await commands.run("files.saveFormat.resetFile", "palette");
    await settle();
    expect(q('[data-item="message"]')!.textContent).toContain(
      "Rename suggestions are on again for data.",
    );
    expect(saved).toEqual({ version: 1, never: [] });
    await save();
    expect(bar()).not.toBeNull();
  });

  it("Turn On Again for All Files asks with the number of files, from a list kept from before", async () => {
    render({ version: 1, never: ["/w/a", "/w/b"] });
    await open("/w/a", '{"a": 1}\n');
    await save();
    expect(bar()).toBeNull();
    expect(commands.get("files.saveFormat.resetAll")!.when?.()).toBe(true);
    void commands.run("files.saveFormat.resetAll", "palette");
    await settle();
    expect(q('[role="alertdialog"]')!.textContent).toContain(
      "Turn rename suggestions on again for 2 files?",
    );
    await answer("confirm");
    expect(saved).toEqual({ version: 1, never: [] });
    expect(q('[data-item="message"]')!.textContent).toContain(
      "Rename suggestions are on again for 2 files.",
    );
    await save();
    expect(bar()).not.toBeNull();
  });

  it("Save As starts with the suggested name; not with Never", async () => {
    render();
    await open("/w/data", '{"a": 1}\n');
    await commands.run("workbench.action.files.saveAs", "palette");
    await settle();
    expect(calls.filter(([c]) => c === "pick_save_file").at(-1)![1]).toEqual({
      title: "Save As",
      suggestedName: "data.json",
    });
    await save();
    await click('[data-notice="save-format"] .never');
    await commands.run("workbench.action.files.saveAs", "palette");
    await settle();
    expect(calls.filter(([c]) => c === "pick_save_file").at(-1)![1]).toMatchObject({
      suggestedName: "data",
    });
  });

  it("no bar for a .json, plain text, a shell script named by its extension, or with the setting off", async () => {
    render();
    await open("/w/data.json", '{"a": 1}\n');
    await save();
    expect(bar()).toBeNull();
    await open("/w/notes", "just words\n");
    await save();
    expect(bar()).toBeNull();
    await open("/w/run.sh", "#!/bin/bash\necho\n");
    await save();
    expect(bar()).toBeNull();
    suggestSaveFormat.set(false);
    await open("/w/other", '{"b": 2}\n');
    await save();
    expect(bar()).toBeNull();
    // Without a suggestion possible, save-format.json is never read.
    expect(calls.some(([c, a]) => c === "read_settings" && a.file === "save-format.json")).toBe(
      false,
    );
  });

  it("the bar belongs to its document: another tab hides it", async () => {
    render();
    await open("/w/data", '{"a": 1}\n');
    await save();
    expect(bar()).not.toBeNull();
    await open("/w/other.txt", "x\n");
    expect(bar()).toBeNull();
  });
});
