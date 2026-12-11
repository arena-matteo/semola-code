// Encoding and line breaks in the mounted workbench (m1-encoding-eol, THINK decision 6): the
// Change File Encoding and Change End of Line Sequence commands with their quick picks, the
// read-only editor for binary files and the status bar, against a fake backend.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { ENCODING_NAMES, encodingChoices, encodingLabel } from "../lib/editor/encodings";
import { CATALOGS } from "../lib/i18n";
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

const utf8: ReadResult = {
  text: "caffè\nπ\n",
  encoding: "UTF-8",
  hadBom: false,
  hadErrors: false,
  eol: "lf",
  mixedEol: false,
  isBinary: false,
  size: 10,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let calls: [string, Record<string, unknown>][];
let docs: DocumentsStore;
let commands: CommandRegistry;
let read: (args: Record<string, unknown>) => unknown;
let write: (args: Record<string, unknown>) => unknown;

function render() {
  calls = [];
  read = () => utf8;
  write = () => ({ size: 10, mtime: 1 });
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log") return null;
    if (cmd === "get_log_info") throw { code: "Internal", message: "no log" };
    calls.push([cmd, args]);
    switch (cmd) {
      case "pick_open_file":
        return "/d/notes.txt";
      case "read_file":
        return read(args);
      case "write_file":
        return write(args);
      case "set_dirty":
        return null;
      case "list_encodings":
        return [...ENCODING_NAMES];
      default:
        throw new Error(`unexpected ${cmd}`);
    }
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
const names = () => calls.map(([c]) => c);
const lastCall = (cmd: string) => calls.filter(([c]) => c === cmd).at(-1)?.[1];

async function open() {
  await docs.openPath("/d/notes.txt");
  await settle();
}

/** The rows of the open quick pick: [id, text]. */
const rows = () =>
  [...target.querySelectorAll<HTMLElement>(".quick-pick [role=option]")].map((li) => [
    li.dataset.item!,
    li.textContent!.replace(/\s+/g, " ").trim(),
  ]);

const pickInput = () => q(".quick-pick input") as HTMLInputElement;

function key(key: string) {
  pickInput().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  flushSync();
}

function type(text: string) {
  const input = pickInput();
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  flushSync();
}

async function choose(id: string) {
  q(`.quick-pick [data-item="${id}"]`)!.click();
  await settle();
}

describe("encodings", () => {
  it("every offered encoding has a label in English and Italian", () => {
    expect(ENCODING_NAMES).toHaveLength(38);
    for (const name of ENCODING_NAMES) {
      expect(CATALOGS.en).toHaveProperty(`encoding.label.${name}`);
      expect(CATALOGS.it).toHaveProperty(`encoding.label.${name}`);
    }
    expect(encodingLabel("windows-1252")).toBe("Western European (Windows)");
    expect(encodingLabel("x-unknown")).toBe("x-unknown");
  });

  it("Save offers UTF-8 with BOM and keeps a UTF-16 file's BOM choice; Reopen ignores BOMs", () => {
    const list = ["UTF-8", "UTF-16LE", "windows-1252"];
    expect(encodingChoices(list, "save", { encoding: "UTF-16LE", bom: false })).toEqual([
      { encoding: "UTF-8", bom: false },
      { encoding: "UTF-8", bom: true },
      { encoding: "UTF-16LE", bom: false },
      { encoding: "windows-1252", bom: false },
    ]);
    expect(encodingChoices(list, "save", { encoding: "UTF-8", bom: false })[2]).toEqual({
      encoding: "UTF-16LE",
      bom: true,
    });
    expect(encodingChoices(list, "reopen", { encoding: "UTF-8", bom: true })).toHaveLength(3);
  });
});

describe("encoding and line breaks in the workbench", () => {
  it("the status bar shows the document's encoding and line breaks", async () => {
    render();
    read = () => ({ ...utf8, encoding: "Shift_JIS", eol: "cr" });
    await open();
    expect(q('[data-item="encoding"]')!.textContent).toBe("Shift_JIS");
    expect(q('[data-item="eol"]')!.textContent).toBe("CR");
  });

  it("Change End of Line Sequence: the pick marks the current one; CR makes the tab dirty and is saved", async () => {
    render();
    await open();
    void commands.run("workbench.action.editor.changeEOL", "palette");
    await settle();
    expect(pickInput().getAttribute("aria-label")).toBe("Select the end of line sequence");
    expect(rows()).toEqual([
      ["lf", "LF (Linux, macOS) current"],
      ["crlf", "CRLF (Windows)"],
      ["cr", "CR (classic Mac OS)"],
    ]);
    expect(q('.quick-pick [aria-selected="true"]')!.dataset.item).toBe("lf");
    key("End");
    key("Enter");
    await settle();
    expect(q(".quick-pick")).toBeNull();
    expect(q('[data-item="eol"]')!.textContent).toBe("CR");
    expect(docs.current()!.dirty).toBe(true);
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", ctrlKey: true, cancelable: true }),
    );
    await settle();
    expect(lastCall("write_file")).toMatchObject({ eol: "cr", encoding: "UTF-8", bom: false });
    expect(docs.current()!.dirty).toBe(false);
  });

  it("Esc closes a pick without changing anything and gives the focus back", async () => {
    render();
    await open();
    view().focus();
    const before = document.activeElement;
    void commands.run("workbench.action.editor.changeEOL", "palette");
    await settle();
    expect(document.activeElement).toBe(pickInput());
    key("Escape");
    await settle();
    expect(q(".quick-pick")).toBeNull();
    expect(document.activeElement).toBe(before);
    expect(docs.current()).toMatchObject({ eol: "lf", dirty: false });
  });

  it("Reopen with Encoding: the action, then the list with labels and search", async () => {
    render();
    await open();
    void commands.run("workbench.action.editor.changeEncoding", "palette");
    await settle();
    expect(rows().map(([id]) => id)).toEqual(["reopen", "save"]);
    await choose("reopen");
    expect(names()).toContain("list_encodings");
    expect(pickInput().value).toBe("");
    expect(rows()).toHaveLength(38);
    expect(rows()[0]).toEqual(["UTF-8", "UTF-8 Unicode · current"]);
    expect(rows()[3]).toEqual(["windows-1252", "windows-1252 Western European (Windows)"]);
    type("japanese");
    expect(rows().map(([id]) => id)).toEqual(
      expect.arrayContaining(["Shift_JIS", "EUC-JP", "ISO-2022-JP"]),
    );
    type("1252");
    expect(rows().map(([id]) => id)[0]).toBe("windows-1252");
    read = (args) =>
      args.encoding === "windows-1252"
        ? { ...utf8, text: "caffÃ¨\n", encoding: "windows-1252" }
        : utf8;
    key("Enter");
    await settle();
    expect(lastCall("read_file")).toEqual({
      path: "/d/notes.txt",
      encoding: "windows-1252",
      limits: { largeMb: 20, maxMb: 256 },
    });
    expect(view().state.doc.toString()).toBe("caffÃ¨\n");
    expect(q('[data-item="encoding"]')!.textContent).toBe("windows-1252");
  });

  it("Reopen with Encoding asks first when the document is modified", async () => {
    render();
    await open();
    const v = view();
    v.dispatch({ changes: { from: 0, insert: "x" } });
    flushSync();
    calls.length = 0;
    mockIPC((cmd, payload) => {
      const args = (payload ?? {}) as Record<string, unknown>;
      if (cmd === "plugin:log|log" || cmd === "set_dirty") return null;
      calls.push([cmd, args]);
      if (cmd === "list_encodings") return [...ENCODING_NAMES];
      if (cmd === "confirm_save") return "cancel";
      throw new Error(`unexpected ${cmd}`);
    });
    void commands.run("workbench.action.editor.changeEncoding", "palette");
    await settle();
    await choose("reopen");
    await choose("ISO-8859-15");
    expect(names()).toContain("confirm_save");
    expect(names()).not.toContain("read_file");
    expect(v.state.doc.toString()).toBe("xcaffè\nπ\n");
  });

  it("Save with Encoding writes UTF-16 LE with a BOM, and UTF-8 with BOM is offered", async () => {
    render();
    await open();
    void commands.run("workbench.action.editor.changeEncoding", "palette");
    await settle();
    await choose("save");
    expect(rows().slice(0, 3)).toEqual([
      ["UTF-8", "UTF-8 Unicode · current"],
      ["UTF-8+bom", "UTF-8 with BOM Unicode"],
      ["UTF-16LE+bom", "UTF-16LE with BOM Unicode, little endian"],
    ]);
    await choose("UTF-16LE+bom");
    expect(lastCall("write_file")).toEqual({
      path: "/d/notes.txt",
      text: "caffè\nπ\n",
      encoding: "UTF-16LE",
      bom: true,
      eol: "lf",
    });
    expect(q('[data-item="encoding"]')!.textContent).toBe("UTF-16LE");
  });

  it("an unrepresentable character: the error names it and the document is unchanged", async () => {
    render();
    await open();
    write = () => {
      throw {
        code: "Encoding",
        message: "'π' (U+03C0) at line 2, column 1 cannot be represented in windows-1252",
      };
    };
    void commands.run("workbench.action.editor.changeEncoding", "palette");
    await settle();
    await choose("save");
    await choose("windows-1252");
    expect(q('[role="alert"]')!.textContent).toContain(
      "Could not save notes.txt in windows-1252: “π” (U+03C0) at line 2, column 1",
    );
    expect(q('[data-item="encoding"]')!.textContent).toBe("UTF-8");
  });

  it("a binary file is read-only with a notice; save and EOL are off, reopen is on", async () => {
    render();
    read = () => ({ ...utf8, text: "PNG\u0000�", hadErrors: true, isBinary: true });
    await open();
    expect(q('[data-notice="read-only"]')!.textContent).toContain(
      "notes.txt looks like a binary file: it is shown read-only.",
    );
    expect(q('.banner[role="alert"]')).toBeNull();
    expect(q('[data-read-only="true"]')).not.toBeNull();
    expect(view().state.readOnly).toBe(true);
    expect(commands.enabled("workbench.action.files.save")).toBe(false);
    expect(commands.enabled("workbench.action.files.saveAs")).toBe(false);
    expect(commands.enabled("workbench.action.editor.changeEOL")).toBe(false);
    expect(commands.enabled("workbench.action.editor.changeEncoding")).toBe(true);
    void commands.run("workbench.action.editor.changeEncoding", "palette");
    await settle();
    expect(rows().map(([id]) => id)).toEqual(["reopen"]);
    read = () => ({ ...utf8, text: "PNG\u0000ÿ", encoding: "windows-1252" });
    await choose("reopen");
    await choose("windows-1252");
    // Reopened as text in a chosen encoding: editable again.
    expect(q('[data-notice="read-only"]')).toBeNull();
    expect(view().state.readOnly).toBe(false);
    expect(names()).not.toContain("write_file");
  });

  it("the commands are in the File category, in English and Italian", () => {
    render();
    expect(commands.get("workbench.action.editor.changeEncoding")).toMatchObject({
      category: "command.category.file",
    });
    expect(CATALOGS.it["command.workbench.action.editor.changeEOL"]).toBe(
      "Cambia sequenza di fine riga",
    );
    expect(commands.enabled("workbench.action.editor.changeEncoding")).toBe(false);
  });
});
