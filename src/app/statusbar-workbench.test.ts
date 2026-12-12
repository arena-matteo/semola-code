// Status-bar items in the mounted workbench (m1-status-bar, THINK decisions 2-5): texts, clicks
// to their commands, Go to Line/Column and the indentation picker, against a fake backend.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import { indentUnit } from "@codemirror/language";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { createStatusBarItems, type StatusBarItems } from "../lib/statusbar/items";
import { ENCODING_NAMES } from "../lib/editor/encodings";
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

const crlf: ReadResult = {
  text: '{\r\n  "a": 1,\r\n  "b": [\r\n    2\r\n  ]\r\n}\r\n',
  encoding: "UTF-8",
  hadBom: false,
  hadErrors: false,
  eol: "crlf",
  mixedEol: false,
  isBinary: false,
  size: 40,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let calls: [string, Record<string, unknown>][];
let logged: string[];
let docs: DocumentsStore;
let commands: CommandRegistry;
let items: StatusBarItems;
let read: () => unknown;

function render() {
  calls = [];
  logged = [];
  read = () => crlf;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log") {
      logged.push(String(args.message));
      return null;
    }
    if (cmd === "get_log_info") throw { code: "Internal", message: "no log" };
    calls.push([cmd, args]);
    switch (cmd) {
      case "read_file":
        return read();
      case "write_file":
        return { size: 34, mtime: 1 };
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
  items = createStatusBarItems();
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
      statusItems: items,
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
const item = (id: string) => q(`.status-bar [data-item="${id}"]`);
const text = (id: string) => item(id)?.textContent?.trim();
const rows = () =>
  [...target.querySelectorAll<HTMLElement>(".quick-pick [role=option]")].map(
    (li) => li.dataset.item!,
  );

async function open() {
  await docs.openPath("/d/data.json");
  await settle();
}

async function choose(id: string) {
  q(`.quick-pick [data-item="${id}"]`)!.click();
  await settle();
}

function typeInBox(value: string, key = "Enter") {
  const input = q(".box input") as HTMLInputElement;
  input.value = value;
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  flushSync();
}

describe("status-bar items", () => {
  it("no document: no editor items", () => {
    render();
    for (const id of ["cursor", "indentation", "encoding", "eol", "language"]) {
      expect(item(id)).toBeNull();
    }
  });

  it("shows Ln/Col, indentation, encoding, EOL and the language in VS Code's order", async () => {
    render();
    await open();
    const ids = [...target.querySelectorAll<HTMLElement>(".status-bar .right [data-item]")]
      .map((el) => el.dataset.item)
      .filter((id) => ["cursor", "indentation", "encoding", "eol", "language"].includes(id!));
    expect(ids).toEqual(["cursor", "indentation", "encoding", "eol", "language"]);
    expect(text("cursor")).toBe("Ln 1, Col 1");
    expect(text("indentation")).toBe("Spaces: 2");
    expect(text("encoding")).toBe("UTF-8");
    expect(text("eol")).toBe("CRLF");
    // The detected language's name (m1-language-registry), how it was found in the tooltip.
    expect(text("language")).toBe("JSON");
    expect(item("language")!.title).toBe(
      "Language mode, detected from the extension and the content (language choice comes later)",
    );
    // Clickable items are buttons with a tooltip; the language is plain text.
    expect(item("eol")!.tagName).toBe("BUTTON");
    expect(item("eol")!.title).toBe("Select End of Line Sequence");
    expect(item("language")!.tagName).toBe("SPAN");
  });

  it("the cursor item counts the selected characters", async () => {
    render();
    await open();
    view().dispatch({ selection: { anchor: 0, head: 4 } });
    flushSync();
    expect(text("cursor")).toBe("Ln 2, Col 3 (4 selected)");
    view().dispatch({ selection: { anchor: 1 } });
    flushSync();
    expect(text("cursor")).toBe("Ln 1, Col 2");
  });

  it("texts follow the UI language", async () => {
    render();
    await open();
    setCurrentLocale("it");
    flushSync();
    expect(text("cursor")).toBe("Riga 1, colonna 1");
    expect(text("indentation")).toBe("Spazi: 2");
    // Linguist's names are not translated; the tooltip is.
    expect(text("language")).toBe("JSON");
    expect(item("language")!.title).toBe(
      "Linguaggio, riconosciuto dall'estensione e dal contenuto (la scelta del linguaggio arriverà più avanti)",
    );
  });

  it("clicking EOL converts CRLF to LF: modified, then saved with LF", async () => {
    render();
    await open();
    item("eol")!.click();
    await settle();
    expect(logged.some((m) => m.includes("command.run") && m.includes("statusBar"))).toBe(true);
    expect(rows()).toEqual(["lf", "crlf", "cr"]);
    await choose("lf");
    expect(text("eol")).toBe("LF");
    expect(docs.current()!.dirty).toBe(true);
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "s", ctrlKey: true, cancelable: true }),
    );
    await settle();
    expect(calls.filter(([c]) => c === "write_file").at(-1)?.[1]).toMatchObject({ eol: "lf" });
    expect(docs.current()!.dirty).toBe(false);
  });

  it("clicking the encoding opens Change File Encoding", async () => {
    render();
    await open();
    item("encoding")!.click();
    await settle();
    expect(rows()).toEqual(["reopen", "save"]);
  });

  it("a read-only document's EOL item is not clickable", async () => {
    render();
    read = () => ({ ...crlf, isBinary: true });
    await open();
    expect(item("eol")!.tagName).toBe("SPAN");
  });
});

describe("Go to Line/Column", () => {
  it("Ctrl+G and the cursor item open the box; 4:5 moves there and focuses the editor", async () => {
    render();
    await open();
    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "g", ctrlKey: true, cancelable: true }),
    );
    await settle();
    expect(q(".box p")!.textContent).toBe(
      "Current line: 1 of 7. Type a line number, and optionally a column after a colon (42:7).",
    );
    typeInBox("4:5");
    await settle();
    expect(q(".box")).toBeNull();
    expect(text("cursor")).toBe("Ln 4, Col 5");
    expect(document.activeElement).toBe(q(".cm-content"));

    item("cursor")!.click();
    await settle();
    expect(q(".box")).not.toBeNull();
    // Past the end: the last line.
    typeInBox("999");
    await settle();
    expect(text("cursor")).toBe("Ln 7, Col 1");
  });

  it("bad input keeps the box open with a message; Esc closes it", async () => {
    render();
    await open();
    await commands.run("workbench.action.gotoLine", "palette");
    await settle();
    typeInBox("abc");
    expect(q(".box [role=alert]")!.textContent).toBe(
      "Type a line number such as 42, or a line and a column such as 42:7.",
    );
    expect((q(".box input") as HTMLInputElement).getAttribute("aria-invalid")).toBe("true");
    typeInBox("abc", "Escape");
    await settle();
    expect(q(".box")).toBeNull();
    expect(text("cursor")).toBe("Ln 1, Col 1");
  });

  it("is not available without a document", () => {
    render();
    expect(commands.enabled("workbench.action.gotoLine")).toBe(false);
  });
});

describe("indentation", () => {
  it("the item offers spaces, tabs and detection; Tabs then 8 changes the editor, not the text", async () => {
    render();
    await open();
    item("indentation")!.click();
    await settle();
    expect(rows()).toEqual([
      "editor.action.indentUsingSpaces",
      "editor.action.indentUsingTabs",
      "editor.action.detectIndentation",
    ]);
    await choose("editor.action.indentUsingTabs");
    expect(rows()).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    await choose("8");
    expect(q(".quick-pick")).toBeNull();
    expect(text("indentation")).toBe("Tab Size: 8");
    expect(view().state.facet(indentUnit)).toBe("\t");
    expect(view().state.tabSize).toBe(8);
    expect(docs.current()!.dirty).toBe(false);
    expect(view().state.doc.toString()).toContain('  "a": 1,');
  });

  it("Indent Using Spaces marks the current size; Detect goes back to the file's", async () => {
    render();
    await open();
    void commands.run("editor.action.indentUsingSpaces", "palette");
    await settle();
    expect(q('.quick-pick [data-item="2"]')!.textContent).toContain("current");
    expect(q('.quick-pick [aria-selected="true"]')!.dataset.item).toBe("2");
    await choose("4");
    expect(text("indentation")).toBe("Spaces: 4");
    await commands.run("editor.action.detectIndentation", "palette");
    await settle();
    expect(text("indentation")).toBe("Spaces: 2");
  });

  it("each document keeps its own indentation across tab switches", async () => {
    render();
    await open();
    read = () => ({ ...crlf, text: "fn() {\n\treturn;\n}\n", eol: "lf" });
    await docs.openPath("/d/b.c");
    await settle();
    expect(text("indentation")).toBe("Tab Size: 4");
    docs.activate(docs.document(1)!.id);
    await settle();
    expect(text("indentation")).toBe("Spaces: 2");
    expect(view().state.facet(indentUnit)).toBe("  ");
  });

  it("the commands are in the Editor and Go categories", () => {
    render();
    expect(commands.get("editor.action.indentUsingTabs")!.category).toBe("command.category.editor");
    expect(commands.get("workbench.action.gotoLine")!.category).toBe("command.category.go");
  });
});
