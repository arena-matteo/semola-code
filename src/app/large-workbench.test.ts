// Large-file mode in the mounted workbench (m1-large-file-mode, THINK decision 4): the banner
// with progress while the chunks arrive, a read-only editor until the last one, then the plain
// editor (no folding) that saves in chunks; find counts after a pause.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorView } from "@codemirror/view";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry } from "../lib/commands/registry";
import type { AppInfo, Chunk } from "../lib/ipc/types";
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
const SIZE = 30 * 1024 * 1024;

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let docs: DocumentsStore;
let calls: [string, Record<string, unknown>][];
/** Resolves the pending chunk request. */
let release: (() => void) | null;

function render() {
  calls = [];
  release = null;
  let sent = 0;
  const texts = ["alpha (beta)\n  gamma\n", "delta alpha\n", "alpha end"];
  mockIPC(async (cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log") return null;
    if (cmd === "get_log_info") throw { code: "Internal", message: "no log" };
    calls.push([cmd, args]);
    switch (cmd) {
      case "read_file":
        return {
          large: true,
          id: 1,
          size: SIZE,
          encoding: "UTF-8",
          hadBom: false,
          isBinary: false,
        };
      case "read_file_chunk": {
        // The second chunk waits for the test, so the loading state can be looked at.
        if (sent === 1) await new Promise<void>((resolve) => (release = resolve));
        const text = texts[sent++]!;
        const done = sent === texts.length;
        return {
          text,
          done,
          bytesRead: done ? SIZE : sent * 10 * 1024 * 1024,
          size: SIZE,
          eol: done ? "lf" : null,
          mixedEol: done ? false : null,
          hadErrors: false,
        } satisfies Chunk;
      }
      case "write_begin":
        return 9;
      case "write_chunk":
        return null;
      case "write_commit":
        return { size: SIZE, mtime: 1 };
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
      commands: createCommandRegistry(),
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
const settle = async (n = 8) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const view = () => EditorView.findFromDOM(q(".cm-editor")!)!;
const press = (init: KeyboardEventInit) => {
  window.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
  flushSync();
};

describe("large-file mode in the workbench", () => {
  it("shows the banner with progress, read-only, then the plain editor without folding", async () => {
    render();
    await docs.openPath("/d/big.log");
    await settle();
    const banner = q('[data-notice="large"]')!;
    expect(banner.getAttribute("role")).toBe("status");
    expect(banner.textContent).toContain("Large file (30 MB): plain mode.");
    expect(q('[data-large="loading"]')!.textContent).toContain("Loading… 33%");
    expect(q("progress")!.getAttribute("aria-label")).toBe("Loading big.log");
    expect(view().state.readOnly).toBe(true);
    release!();
    await settle();
    expect(q('[data-large="loading"]')).toBeNull();
    expect(q("progress")).toBeNull();
    expect(q('[data-notice="large"]')).not.toBeNull();
    expect(view().state.readOnly).toBe(false);
    expect(view().state.doc.toString()).toBe("alpha (beta)\n  gamma\ndelta alpha\nalpha end");
    expect(q(".cm-foldGutter")).toBeNull();
    expect(q('.code-editor[data-large="true"]')).not.toBeNull();
    // Edited and saved in chunks.
    view().dispatch({ changes: { from: 0, insert: "x" } });
    expect(docs.current()!.dirty).toBe(true);
    press({ key: "s", code: "KeyS", ctrlKey: true });
    await settle();
    expect(calls.map(([c]) => c)).toEqual(
      expect.arrayContaining(["write_begin", "write_chunk", "write_commit"]),
    );
    expect(calls.map(([c]) => c)).not.toContain("write_file");
    expect(docs.current()!.dirty).toBe(false);
  });

  it("speaks Italian, and the find count comes after a pause", async () => {
    render();
    setCurrentLocale("it");
    await docs.openPath("/d/big.log");
    await settle();
    release!();
    await settle();
    expect(q('[data-notice="large"]')!.textContent).toContain(
      "File grande (30 MB): modalità testo semplice.",
    );
    press({ key: "f", code: "KeyF", ctrlKey: true });
    await settle();
    const input = q(".find-widget input") as HTMLInputElement;
    input.value = "alpha";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    const count = () => q('[data-find="count"]')!.textContent!.trim();
    expect(count()).toBe("");
    await new Promise((r) => setTimeout(r, 350));
    flushSync();
    expect(count()).toBe("1 di 3");
  });
});
