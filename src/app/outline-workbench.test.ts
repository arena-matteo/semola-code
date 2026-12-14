// The Outline view in the workbench (m1-outline-json-xml, THINK decisions 5 and 7): a third
// Activity Bar view under Explorer and Search, and Focus on Outline View; end to end
// with the real editor and parsers: a click selects the node's range, the cursor's node is
// highlighted and revealed, every family gives its outline, a large file says it has none.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, tick, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import type { AppInfo, Chunk, ReadResult } from "../lib/ipc/types";
import { createLayoutStore, type LayoutStore } from "./layout/store";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";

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
/** The fake disk: path → text; a path starting with /big/ is read as a large file. */
let files: Record<string, string> = {};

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

function render(): { store: LayoutStore; commands: CommandRegistry } {
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    switch (cmd) {
      case "read_file": {
        const path = String(args.path);
        if (path.startsWith("/big/"))
          return {
            large: true,
            id: 1,
            size: 40e6,
            encoding: "UTF-8",
            hadBom: false,
            isBinary: false,
          };
        return read(files[path] ?? "");
      }
      case "read_file_chunk":
        return {
          text: '{"a": 1}',
          done: true,
          bytesRead: 40e6,
          size: 40e6,
          eol: "lf",
          mixedEol: false,
          hadErrors: false,
        } satisfies Chunk;
      case "set_watched":
        return { roots: 0, files: 0, ignored: 0, polled: 0 };
      case "get_log_info":
        throw { code: "Internal", message: "no log" };
      default:
        return null;
    }
  });
  const store = createLayoutStore();
  const commands = createCommandRegistry(() => {});
  docs = createDocumentsStore();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: { info, error: null, store, commands, documents: docs, log: () => {}, mac: false },
  });
  flushSync();
  return { store, commands };
}

const q = (s: string) => target.querySelector<HTMLElement>(s);
const section = () => q('aside [role="region"][aria-label="Outline"]');

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target.remove();
  clearMocks();
  files = {};
});

const view = () => EditorView.findFromDOM(q(".cm-editor")!)!;
const labels = () =>
  [...(section()?.querySelectorAll<HTMLElement>('[role="treeitem"] .label') ?? [])].map(
    (e) => e.textContent,
  );
const row = (id: string) => section()!.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);

/** The workbench with the Outline view shown. */
function renderOutline(): void {
  render().store.selectView("outline");
  flushSync();
}

/** Opens a file of the fake disk and waits for its outline (300 ms after the last change). */
async function open(path: string, text: string, first: string): Promise<void> {
  files[path] = text;
  await docs.openPath(path);
  flushSync();
  await expect.poll(() => (flushSync(), labels()[0]), { timeout: 4000 }).toBe(first);
}

describe("outline view in the workbench", () => {
  it("is the third Activity Bar view; the Explorer view has the file tree alone", () => {
    const { store } = render();
    const buttons = [...target.querySelectorAll<HTMLElement>(".activity-bar [data-view]")];
    expect(buttons.map((b) => b.dataset.view)).toEqual([
      "explorer",
      "search",
      "outline",
      "settings",
    ]);
    const icon = q('.activity-bar [data-view="outline"]')!;
    expect(icon.getAttribute("aria-label")).toBe("Outline");
    expect(icon.style.getPropertyValue("--tint")).toBe("var(--wb-icon-outline)");
    expect(section()).toBeNull();
    icon.click();
    flushSync();
    expect(store.current()).toMatchObject({ activeView: "outline", sidebarVisible: true });
    expect(icon.getAttribute("aria-pressed")).toBe("true");
    expect(q('aside[data-view="outline"] > [role="region"]')).toBe(section());
    expect(section()!.querySelector("header h2")!.textContent).toBe("Outline");
    expect(section()!.querySelector(".message")!.textContent).toBe(
      "The active tab has no text to outline.",
    );
    icon.click();
    flushSync();
    expect(store.current().sidebarVisible).toBe(false);
  });

  it("Focus on Outline View shows the view, also with the side bar hidden", async () => {
    const { store, commands } = render();
    store.toggleSidebar();
    flushSync();
    await commands.run("outline.focus", "palette");
    await tick();
    flushSync();
    expect(store.current()).toMatchObject({ activeView: "outline", sidebarVisible: true });
    expect(section()).not.toBeNull();
  });
});

describe("outline end to end, with the real editor", () => {
  const JSON_TEXT =
    '{\n  "server": {\n    "host": "a",\n    "port": 8080\n  },\n  "tags": ["x", "y"]\n}\n';

  it("JSON: a click selects the node's range, Enter moves the focus to the editor", async () => {
    renderOutline();
    await open("/w/data.json", JSON_TEXT, "server");
    expect(labels()).toEqual(["server", "host", "port", "tags", "0", "1"]);
    const tree = section()!.querySelector<HTMLElement>('[role="tree"]')!;
    tree.focus();
    row("/server/port")!.click();
    flushSync();
    const from = JSON_TEXT.indexOf('"port"');
    const to = JSON_TEXT.indexOf("8080") + 4;
    expect(view().state.selection.main).toMatchObject({ from, to, head: from });
    expect(document.activeElement).toBe(tree);
    tree.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    tree.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    flushSync();
    const tags = JSON_TEXT.indexOf('"tags"');
    expect(view().state.selection.main).toMatchObject({ from: tags, head: tags });
    expect(document.activeElement?.closest(".cm-editor")).not.toBeNull();
  });

  it("JSON: moving the cursor highlights its node and expands the parents", async () => {
    renderOutline();
    await open("/w/data.json", JSON_TEXT, "server");
    section()!.querySelector<HTMLElement>(".row[data-id='/server'] .twisty")!.click();
    flushSync();
    expect(labels()).not.toContain("host");
    view().dispatch({ selection: { anchor: JSON_TEXT.indexOf('"a"') + 1 } });
    flushSync();
    expect(labels()).toContain("host");
    expect(row("/server/host")!.classList.contains("selected")).toBe(true);
    expect(row("/server/host")!.getAttribute("aria-selected")).toBe("true");
  });

  it("XML: elements with attributes; a click selects the element", async () => {
    const xml =
      '<?xml version="1.0"?>\n<ns:root xmlns:ns="urn:x">\n  <item id="i1">text</item>\n</ns:root>\n';
    renderOutline();
    await open("/w/data.xml", xml, "ns:root");
    expect(labels()).toEqual(["ns:root", "@xmlns:ns", "item"]);
    row("/ns:root/item")!.click();
    flushSync();
    const from = xml.indexOf("<item");
    expect(view().state.selection.main).toMatchObject({
      from,
      to: xml.indexOf("</item>") + "</item>".length,
    });
  });

  it("YAML, Markdown, TOML and properties give their outlines", async () => {
    renderOutline();
    await open("/w/conf.yaml", "server:\n  host: a\nlist:\n  - 1\n", "server");
    expect(labels()).toEqual(["server", "host", "list", "0"]);
    await open("/w/README.md", "# Title\n\n## Part\n\ntext\n", "Title");
    expect(labels()).toEqual(["Title", "Part"]);
    await open("/w/Cargo.toml", '[package]\nname = "x"\n', "package");
    expect(labels()).toEqual(["package", "name"]);
    await open("/w/app.properties", "a.b = 1\nc: 2\n", "a.b");
    expect(labels()).toEqual(["a.b", "c"]);
  });

  it("says why there is none: another language, a large file", async () => {
    renderOutline();
    files["/w/main.py"] = "x = 1\n";
    await docs.openPath("/w/main.py");
    await expect
      .poll(() => (flushSync(), section()!.querySelector(".message")?.textContent), {
        timeout: 4000,
      })
      .toBe("No outline for Python.");
    await docs.openPath("/big/huge.json");
    await expect
      .poll(() => (flushSync(), section()!.querySelector(".message")?.textContent), {
        timeout: 4000,
      })
      .toBe("No outline for large files.");
  });
});
