// Large-file mode (m1-large-file-mode, THINK decisions 4-7): the text helpers, the editor setup,
// the documents store with chunked reads and saves, the limits, the startup files and the
// measurements.
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { get } from "svelte/store";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { EditorState, Text } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { foldService } from "@codemirror/language";
import { undo } from "@codemirror/commands";
import { createEditorState } from "./editor";
import {
  appendChunk,
  formatSize,
  inputLatency,
  largeFile,
  percentile95,
  startStallMonitor,
  textChunks,
} from "./large";
import { createDocumentsStore, noticeMessage } from "./documents";
import { openStartupFiles } from "../../app/startup";
import type { Chunk, LargeOpen } from "../ipc/types";
import { setCurrentLocale } from "../i18n/state.svelte";

type Args = Record<string, unknown>;

beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

afterEach(() => {
  clearMocks();
  setCurrentLocale("en");
  vi.useRealTimers();
});

function backend(answers: Record<string, (args: Args) => unknown>) {
  const calls: [string, Args][] = [];
  const events: [string, Record<string, unknown>][] = [];
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Args;
    if (cmd === "plugin:log|log") {
      const message = String(args.message);
      const space = message.indexOf(" ");
      events.push([message.slice(0, space), JSON.parse(message.slice(space + 1)) as never]);
      return null;
    }
    calls.push([cmd, args]);
    const answer = answers[cmd];
    if (!answer) throw new Error(`unexpected command ${cmd}`);
    return answer(args);
  });
  return { calls, events, names: () => calls.map(([c]) => c) };
}

const MB = 1024 * 1024;
const open: LargeOpen = {
  large: true,
  id: 7,
  size: 30 * MB,
  encoding: "UTF-8",
  hadBom: false,
  isBinary: false,
};

/** Chunk answers for `read_file_chunk`, the last one with CRLF line breaks. */
function chunks(texts: string[]): () => Chunk {
  let i = 0;
  let read = 0;
  return () => {
    const text = texts[i++]!;
    read += text.length;
    const done = i === texts.length;
    return {
      text,
      done,
      bytesRead: done ? open.size : read,
      size: open.size,
      eol: done ? "crlf" : null,
      mixedEol: done ? false : null,
      hadErrors: false,
    };
  };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

describe("text helpers", () => {
  it("appends chunks that end mid-line", () => {
    let text = Text.empty;
    for (const chunk of ["one\ntw", "o\nth", "", "ree\n"]) text = appendChunk(text, chunk);
    expect(text.toString()).toBe("one\ntwo\nthree\n");
    expect(text.lines).toBe(4);
  });

  it("cuts the text for saving without splitting a surrogate pair", () => {
    const text = Text.of(["ab😀cd😀"]);
    const pieces = [...textChunks(text, 3)];
    expect(pieces.join("")).toBe("ab😀cd😀");
    // No piece starts or ends with half of a surrogate pair.
    for (const piece of pieces) expect(piece).not.toMatch(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/u);
    expect([...textChunks(Text.empty, 3)]).toEqual([]);
  });

  it("formats sizes in MB", () => {
    expect(formatSize(30 * MB + MB / 2)).toBe("30.5 MB");
    expect(formatSize(256 * MB)).toBe("256 MB");
  });

  it("p95 and the stall monitor", () => {
    expect(percentile95([])).toBe(0);
    expect(percentile95(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
    vi.useFakeTimers();
    let now = 0;
    const monitor = startStallMonitor(16, () => now);
    now = 16;
    vi.advanceTimersByTime(16);
    now = 16 + 216; // the next tick came 200 ms late
    vi.advanceTimersByTime(16);
    now += 16;
    expect(monitor.stop()).toBe(200);
  });
});

describe("large-file editor", () => {
  it("has no folding or bracket matching, carries the largeFile facet, and logs input latency", () => {
    const large = createEditorState("a(b)", {}, "", false, undefined, true);
    const normal = createEditorState("a(b)");
    expect(large.facet(largeFile)).toBe(true);
    expect(normal.facet(largeFile)).toBe(false);
    expect(large.facet(foldService)).toHaveLength(0);
    expect(normal.facet(foldService).length).toBeGreaterThan(0);
    const view = new EditorView({ state: large, parent: document.body });
    expect(view.dom.querySelector(".cm-foldGutter")).toBeNull();
    expect(view.contentDOM.hasAttribute("data-large")).toBe(true);
    view.destroy();
  });

  it("samples key presses to the next frame and logs them every period", async () => {
    const logged: [string, Record<string, unknown>][] = [];
    const view = new EditorView({
      state: EditorState.create({
        extensions: [inputLatency((name, fields) => logged.push([name, fields]), 20)],
      }),
      parent: document.body,
    });
    view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: "b", bubbles: true }));
    // Frames and timers are slow when the whole suite runs: wait for both samples.
    const total = () => logged.reduce((n, [, f]) => n + (f.samples as number), 0);
    for (let i = 0; i < 200 && total() < 2; i++) await new Promise((r) => setTimeout(r, 10));
    expect(total()).toBe(2);
    for (const [name, fields] of logged) {
      expect(name).toBe("editor.inputLatency");
      expect(typeof fields.maxMs).toBe("number");
      expect(typeof fields.p95Ms).toBe("number");
    }
    view.destroy();
  });
});

describe("documents store, large files", () => {
  it("passes the limits, opens a loading tab, reads the chunks, then a fresh clean document", async () => {
    const io = backend({
      read_file: () => open,
      read_file_chunk: chunks(["first\n  x\nsec", "ond\n", "last"]),
      set_dirty: () => null,
    });
    const docs = createDocumentsStore();
    docs.setLimits({ largeMb: 25 });
    docs.setLimits({ maxMb: Number.NaN }); // ignored
    expect(docs.limits()).toEqual({ largeMb: 25, maxMb: 256 });
    await expect(docs.openPath("/d/big.log")).resolves.toBe("opened");
    expect(io.calls[0]).toEqual([
      "read_file",
      { path: "/d/big.log", limits: { largeMb: 25, maxMb: 256 } },
    ]);
    const loading = docs.current()!;
    expect(loading).toMatchObject({ large: { loading: true }, text: "", dirty: false });
    // Not saved, not edited while loading.
    await expect(docs.save(Text.of(["x"]))).resolves.toBe("nothing");
    await settle();
    const doc = docs.current()!;
    expect(doc.id).not.toBe(loading.id);
    expect(doc).toMatchObject({
      large: { loading: false, loaded: open.size },
      eol: "crlf",
      dirty: false,
      indentation: { useTabs: false, size: 2 },
    });
    expect(doc.content!.toString()).toBe("first\n  x\nsecond\nlast");
    expect(io.names().filter((n) => n === "read_file_chunk")).toHaveLength(3);
    const load = io.events.find(([name]) => name === "file.load")![1];
    expect(load).toMatchObject({ bytes: open.size, chunks: 3, lines: 4, encoding: "UTF-8" });
    expect(typeof load.maxStallMs).toBe("number");
    // Edits report the Text; an edit undone is clean again.
    const edited = doc.content!.replace(0, 5, Text.of(["FIRST"]));
    docs.edited(edited);
    expect(docs.current()!.dirty).toBe(true);
    docs.edited(edited.replace(0, 5, Text.of(["first"])));
    expect(docs.current()!.dirty).toBe(false);
  });

  it("saves a large document in chunks and is clean after", async () => {
    const written: string[] = [];
    const io = backend({
      read_file: () => open,
      read_file_chunk: chunks(["abc\ndef"]),
      write_begin: () => 3,
      write_chunk: (args) => {
        written.push(args.text as string);
        return null;
      },
      write_commit: () => ({ size: 9, mtime: 1 }),
      set_dirty: () => null,
    });
    const docs = createDocumentsStore();
    await docs.openPath("/d/big.log");
    await settle();
    const text = docs.current()!.content!.replace(0, 0, Text.of(["new "]));
    docs.edited(text);
    await expect(docs.save(text)).resolves.toBe("saved");
    expect(io.calls.find(([c]) => c === "write_begin")![1]).toEqual({
      path: "/d/big.log",
      encoding: "UTF-8",
      bom: false,
      eol: "crlf",
    });
    expect(written.join("")).toBe("new abc\ndef");
    expect(io.names()).not.toContain("write_file");
    expect(docs.current()!.dirty).toBe(false);
  });

  it("a failed chunk aborts the save and keeps the document modified", async () => {
    const io = backend({
      read_file: () => open,
      read_file_chunk: chunks(["abc"]),
      write_begin: () => 3,
      write_chunk: () => {
        throw { code: "Encoding", message: "x" };
      },
      write_abort: () => null,
      set_dirty: () => null,
    });
    const docs = createDocumentsStore();
    await docs.openPath("/d/big.log");
    await settle();
    const text = Text.of(["changed"]);
    docs.edited(text);
    await expect(docs.save(text)).resolves.toBe("failed");
    expect(io.names()).toContain("write_abort");
    expect(docs.current()!.dirty).toBe(true);
  });

  it("closing the tab while loading ends the read", async () => {
    const io = backend({
      read_file: () => open,
      read_file_chunk: chunks(["a", "b", "c"]),
      close_large_read: () => null,
      set_dirty: () => null,
    });
    const docs = createDocumentsStore();
    await docs.openPath("/d/big.log");
    await docs.close(docs.current()!.id);
    await settle();
    expect(io.names()).toContain("close_large_read");
    expect(get(docs).tabs).toHaveLength(0);
  });

  it("a file above the maximum is not opened, with a message in English and Italian", async () => {
    backend({ read_file: () => ({ tooLarge: true, size: 300 * MB, limit: 256 * MB }) });
    const docs = createDocumentsStore();
    await expect(docs.openPath("/d/huge.log")).resolves.toBe("notShown");
    const notice = get(docs).notice!;
    expect(noticeMessage(notice)).toBe(
      "huge.log is 300 MB, above the 256 MB limit (setting files.maxFileSizeMB): it was not opened.",
    );
    setCurrentLocale("it");
    expect(noticeMessage(notice)).toBe(
      "huge.log pesa 300 MB, oltre il limite di 256 MB (impostazione files.maxFileSizeMB): non è stato aperto.",
    );
  });

  it("the editor undoes edits but never the loading", () => {
    const content = appendChunk(appendChunk(Text.empty, "one\n"), "two");
    const state = createEditorState(content, {}, "", false, undefined, true);
    const view = new EditorView({ state, parent: document.body });
    expect(undo(view)).toBe(false);
    view.dispatch({ changes: { from: 0, insert: "x" } });
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("one\ntwo");
    view.destroy();
  });
});

describe("startup files", () => {
  it("opens the command-line files in order; none or a failure opens nothing", async () => {
    const opened: string[] = [];
    const docs = { openPath: async (path: string) => (opened.push(path), "opened" as const) };
    await expect(openStartupFiles(docs, async () => ["/a.txt", "/b.txt"])).resolves.toBe(2);
    expect(opened).toEqual(["/a.txt", "/b.txt"]);
    await expect(openStartupFiles(docs, async () => [])).resolves.toBe(0);
    await expect(
      openStartupFiles(docs, async () => {
        throw new Error("no");
      }),
    ).resolves.toBe(0);
    expect(opened).toHaveLength(2);
  });
});
