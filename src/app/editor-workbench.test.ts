// The editor inside the mounted workbench, with a fake backend: open, type, save, and what
// the user sees (tab, dirty dot, status bar, banners).
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import type { AppInfo, ReadResult } from "../lib/ipc/types";
import { setCurrentLocale } from "../lib/i18n/state.svelte";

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

const fixture: ReadResult = {
  text: "\tcaffè\r\nnaïve\r\n",
  encoding: "UTF-8",
  hadBom: true,
  eol: "crlf",
  isBinary: false,
  hadErrors: false,
  mixedEol: false,
  size: 22,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let calls: [string, Record<string, unknown>][];
let content: [string, string, string][];
let docs: DocumentsStore;
let readResult: () => unknown;
let pickedPath = "/home/u/notes.txt";

function render(mac = false) {
  calls = [];
  pickedPath = "/home/u/notes.txt";
  content = [];
  readResult = () => fixture;
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log" || cmd.startsWith("plugin:event|")) return null;
    // File watching (m1-file-watching) is checked in explorer-workbench.test.ts.
    if (cmd === "set_watched") return { roots: 0, files: 0, ignored: 0, polled: 0 };
    // Asked once by the workbench at start (m1-log-access).
    if (cmd === "get_log_info")
      return {
        folder: "/opt/semola/data/logs",
        file: "/opt/semola/data/logs/semola-1.log",
        level: "info",
        captureContent: false,
      };
    calls.push([cmd, args]);
    switch (cmd) {
      case "pick_open_file":
        return pickedPath;
      case "read_file":
        return readResult();
      case "write_file":
        return { size: 30, mtime: 1 };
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
      mac,
      documents: docs,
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
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const press = (init: KeyboardEventInit) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { cancelable: true, ...init }));
const view = () => EditorView.findFromDOM(q(".cm-editor")!)!;

async function openFixture() {
  press({ key: "o", ctrlKey: true });
  await settle();
}

describe("editor in the workbench", () => {
  it("switches the whole UI and the open editor to another language live", async () => {
    render();
    await openFixture();
    const v = view();
    v.dispatch({ changes: { from: 0, insert: "x" } });
    flushSync();
    const before = v.state.doc.toString();
    setCurrentLocale("it");
    flushSync();
    expect(q('[data-item="cursor"]')!.textContent).toBe("Riga 1, colonna 1");
    expect(q(".cm-content")!.getAttribute("aria-label")).toBe("Testo di notes.txt");
    expect(v.state.phrase("Fold line")).toBe("Comprimi riga");
    // The terminal opens after the first paint, not with the workbench.
    await vi.waitFor(() => expect(target.textContent).toContain("Terminale"));
    // same view, same text, undo history kept
    expect(view()).toBe(v);
    expect(v.state.doc.toString()).toBe(before);
    setCurrentLocale("en");
    flushSync();
    expect(q(".cm-content")!.getAttribute("aria-label")).toBe("Text of notes.txt");
    expect(v.state.phrase("Fold line")).toBe("Fold line");
    expect(q('[data-item="cursor"]')!.textContent).toBe("Ln 1, Col 1");
  });

  it("shows the welcome tab with an Open button until a file is opened", async () => {
    render();
    expect(q("#editor-tab-welcome")!.textContent).toContain("Welcome");
    q('.content [data-start="workbench.action.files.openFile"]')!.click();
    await settle();
    expect(q("#editor-tab-welcome")).toBeNull();
    const tab = q('[role="tab"][aria-selected="true"]')!;
    expect(tab.textContent!.trim()).toBe("notes.txt");
    expect(tab.title).toBe("/home/u/notes.txt");
  });

  it("Ctrl+O opens the file in CodeMirror with line numbers, folding and the status bar", async () => {
    render();
    await openFixture();
    expect(calls.map(([c]) => c)).toEqual(["pick_open_file", "read_file"]);
    expect(view().state.doc.toString()).toBe("\tcaffè\nnaïve\n");
    expect(q(".cm-lineNumbers")).not.toBeNull();
    expect(q(".cm-foldGutter")).not.toBeNull();
    expect(q(".cm-content")!.getAttribute("aria-label")).toBe("Text of notes.txt");
    expect(q('[data-item="cursor"]')!.textContent).toBe("Ln 1, Col 1");
    expect(q('[data-item="encoding"]')!.textContent).toBe("UTF-8 with BOM");
    expect(q('[data-item="eol"]')!.textContent).toBe("CRLF");
  });

  it("typing marks the tab dirty; Ctrl+S saves the editor text and clears it", async () => {
    render();
    await openFixture();
    const v = view();
    v.dispatch({ changes: { from: v.state.doc.length, insert: "nuovo" } });
    v.dispatch({ selection: { anchor: v.state.doc.length } });
    flushSync();
    expect(q(".dirty")).not.toBeNull();
    expect(q('[data-item="cursor"]')!.textContent).toBe("Ln 3, Col 6");
    expect(calls.at(-1)).toMatchObject(["set_dirty", { dirty: true }]);
    const save = new KeyboardEvent("keydown", { key: "s", ctrlKey: true, cancelable: true });
    window.dispatchEvent(save);
    expect(save.defaultPrevented).toBe(true);
    await settle();
    expect(calls.find(([c]) => c === "write_file")).toEqual([
      "write_file",
      {
        path: "/home/u/notes.txt",
        text: "\tcaffè\nnaïve\nnuovo",
        encoding: "UTF-8",
        bom: true,
        eol: "crlf",
      },
    ]);
    expect(q(".dirty")).toBeNull();
    // The edit reached the content log when the save flushed the batch.
    expect(content).toEqual([
      ["edit", "/home/u/notes.txt", JSON.stringify([{ from: 13, to: 13, insert: "nuovo" }])],
    ]);
  });

  it("undoing back to the saved text makes the tab clean again", async () => {
    render();
    await openFixture();
    const v = view();
    v.dispatch({ changes: { from: 0, insert: "x" } });
    flushSync();
    expect(q(".dirty")).not.toBeNull();
    v.dispatch({ changes: { from: 0, to: 1 } });
    flushSync();
    expect(q(".dirty")).toBeNull();
  });

  it("opening another file gives a fresh editor state", async () => {
    render();
    await openFixture();
    const first = view();
    readResult = () => ({ ...fixture, text: "second\n", eol: "lf", hadBom: false });
    pickedPath = "/home/u/second.txt";
    await openFixture();
    expect(view()).toBe(first); // same view, new state
    expect(view().state.doc.toString()).toBe("second\n");
    expect(q('[data-item="eol"]')!.textContent).toBe("LF");
  });

  it("errors and notices show in a banner that can be dismissed", async () => {
    render();
    readResult = () => {
      throw { code: "PermissionDenied", message: "denied" };
    };
    await openFixture();
    const banner = q('[role="alert"]')!;
    expect(banner.textContent).toContain("Could not open notes.txt: permission denied");
    (banner.querySelector("button") as HTMLButtonElement).click();
    flushSync();
    expect(q(".banner")).toBeNull();
    readResult = () => ({ ...fixture, text: "", isBinary: true });
    await openFixture();
    expect(q('.banner[role="status"]')!.textContent).toContain("looks like a binary file");
  });

  it("uses Cmd on macOS and ignores Ctrl+S there", async () => {
    render(true);
    expect(q('.content [data-start="workbench.action.files.openFile"] kbd')!.textContent).toBe(
      "⌘O",
    );
    press({ key: "o", ctrlKey: true });
    await settle();
    expect(calls).toEqual([]);
    press({ key: "o", metaKey: true });
    await settle();
    expect(calls.map(([c]) => c)).toEqual(["pick_open_file", "read_file"]);
  });

  it("without a document, Ctrl+S does nothing", async () => {
    render();
    press({ key: "s", ctrlKey: true });
    await settle();
    expect(calls).toEqual([]);
  });
});

describe("changes on disk in the workbench (m1-file-watching)", () => {
  const text = (t: string): ReadResult => ({
    ...fixture,
    text: t,
    hadBom: false,
    eol: "lf",
    size: t.length,
  });
  const bar = () => q('[data-notice^="disk-"]');
  const tab = () => q(".tab")!;

  it("a clean document is read again with its cursor; a dirty one gets the bar", async () => {
    render();
    readResult = () => text("one\ntwo\nthree\n");
    await openFixture();
    view().dispatch({ selection: { anchor: 6 } }); // line 2, column 3
    readResult = () => text("one\ntwX\nthree\nfour\n");
    await docs.filesChanged([{ path: pickedPath, kind: "modified" }]);
    await settle();
    expect(view().state.doc.toString()).toBe("one\ntwX\nthree\nfour\n");
    expect(view().state.selection.main.head).toBe(6);
    expect(bar()).toBeNull();
    // Dirty: the bar, with Reload and Keep mine.
    view().dispatch({ changes: { from: 0, insert: "mine " } });
    await settle();
    readResult = () => text("theirs\n");
    await docs.filesChanged([{ path: pickedPath, kind: "modified" }]);
    await settle();
    expect(bar()!.dataset.notice).toBe("disk-changed");
    // The buttons are one group after the message, Reload first.
    expect([...bar()!.children].map((c) => c.className.split(" ")[0])).toEqual([
      "message",
      "actions",
    ]);
    expect(
      [...q(".banner.disk .actions")!.querySelectorAll("button")].map((b) => b.className),
    ).toEqual(
      expect.arrayContaining([expect.stringContaining("reload"), expect.stringContaining("keep")]),
    );
    expect(q(".banner.disk .actions button")!.classList.contains("reload")).toBe(true);
    expect(bar()!.textContent).toContain("“notes.txt” was changed on disk, and you have unsaved");
    q(".banner.disk .keep")!.click();
    await settle();
    expect(bar()).toBeNull();
    expect(view().state.doc.toString()).toContain("mine one");
    readResult = () => text("theirs 2\n");
    await docs.filesChanged([{ path: pickedPath, kind: "modified" }]);
    await settle();
    q(".banner.disk .reload")!.click();
    await settle();
    expect(view().state.doc.toString()).toBe("theirs 2\n");
    expect(bar()).toBeNull();
    expect(tab().classList.contains("dirty")).toBe(false);
  });

  it("a deleted file's tab is struck through and stays; Dismiss hides the bar", async () => {
    render();
    setCurrentLocale("it");
    readResult = () => text("one\n");
    await openFixture();
    await docs.filesChanged([{ path: pickedPath, kind: "removed" }]);
    await settle();
    expect(tab().classList.contains("deleted")).toBe(true);
    // Only the struck-through name shows; "(eliminato)" is for screen readers and the tooltip.
    expect(tab().textContent).toContain("(eliminato)");
    expect(tab().querySelector(".visually-hidden")!.textContent!.trim()).toBe("(eliminato)");
    expect(tab().querySelector("[role=tab]")!.getAttribute("title")).toBe(
      `${pickedPath} (eliminato)`,
    );
    expect(bar()!.textContent).toContain("“notes.txt” è stato eliminato dal disco.");
    expect(bar()!.querySelector("button")!.textContent!.trim()).toBe("Chiudi");
    q(".banner.disk .keep")!.click();
    await settle();
    expect(bar()).toBeNull();
    expect(tab().classList.contains("deleted")).toBe(true);
    expect(view().state.doc.toString()).toBe("one\n");
  });
});
