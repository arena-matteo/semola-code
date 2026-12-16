import { afterEach, describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import {
  baseName,
  createDocumentsStore,
  discardPrompt,
  errorMessage,
  noticeMessage,
} from "./documents";
import type { IpcErrorCode, ReadResult } from "../ipc/types";
import { t } from "../i18n";
import { associations } from "../languages";

type Args = Record<string, unknown>;

/** A fake backend: answers per command and records every call (log calls apart). */
function backend(answers: Record<string, (args: Args) => unknown>) {
  const calls: [string, Args][] = [];
  const events: string[] = [];
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Args;
    if (cmd === "plugin:log|log") {
      events.push(String(args.message));
      return null;
    }
    calls.push([cmd, args]);
    const answer = answers[cmd];
    if (!answer) throw new Error(`unexpected command ${cmd}`);
    return answer(args);
  });
  return { calls, events, names: () => calls.map(([c]) => c) };
}

const crlfBom: ReadResult = {
  text: "caffè\r\nnaïve\r\n",
  encoding: "UTF-8",
  hadBom: true,
  eol: "crlf",
  isBinary: false,
  hadErrors: false,
  mixedEol: false,
  size: 19,
};

/** The last `write_file` call (a `set_dirty` may follow it). */
const lastWrite = (io: ReturnType<typeof backend>) =>
  io.calls.filter(([cmd]) => cmd === "write_file").at(-1);

const tick = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => clearMocks());

describe("documents store", () => {
  it("opens a picked file with LF text and keeps its BOM and EOL", async () => {
    const io = backend({ pick_open_file: () => "/home/u/notes.txt", read_file: () => crlfBom });
    const docs = createDocumentsStore();
    await expect(docs.open()).resolves.toBe("opened");
    expect(docs.current()).toMatchObject({
      path: "/home/u/notes.txt",
      name: "notes.txt",
      encoding: "UTF-8",
      bom: true,
      eol: "crlf",
      size: 19,
      text: "caffè\nnaïve\n",
      dirty: false,
    });
    expect(io.calls).toEqual([
      ["pick_open_file", { title: "Open File" }],
      ["read_file", { path: "/home/u/notes.txt", limits: { largeMb: 20, maxMb: 256 } }],
    ]);
    await tick();
    expect(io.events).toEqual([
      'file.dialog {"kind":"open","outcome":"picked"}',
      'doc.language {"id":"text","by":"heuristics"}',
    ]);
  });

  it("is dirty while the text differs from the saved text, and tells Rust", async () => {
    const io = backend({
      pick_open_file: () => "/d/a.txt",
      read_file: () => ({ ...crlfBom, text: "a\n", hadBom: false, eol: "lf" }),
      set_dirty: () => null,
    });
    const docs = createDocumentsStore();
    await docs.open();
    docs.edited("a\nb");
    expect(docs.current()!.dirty).toBe(true);
    docs.edited("a\nbc"); // still dirty: no new call
    docs.edited("a\n"); // undone back to the saved text
    expect(docs.current()!.dirty).toBe(false);
    expect(io.calls.filter(([c]) => c === "set_dirty")).toEqual([
      ["set_dirty", { dirty: true, prompt: discardPrompt("a.txt") }],
      ["set_dirty", { dirty: false }],
    ]);
    expect(discardPrompt("a.txt")).toEqual({
      title: "Unsaved changes",
      message: "a.txt has unsaved changes. Discard them?",
      discard: "Discard",
      cancel: "Cancel",
    });
  });

  it("a cancelled Open dialog changes nothing", async () => {
    const io = backend({ pick_open_file: () => null });
    const docs = createDocumentsStore();
    await expect(docs.open()).resolves.toBe("cancelled");
    expect(docs.current()).toBeNull();
    expect(io.names()).toEqual(["pick_open_file"]);
    await tick();
    expect(io.events).toEqual(['file.dialog {"kind":"open","outcome":"cancelled"}']);
  });

  it("opens another file in a new tab and keeps the dirty one", async () => {
    let path = "/d/a.txt";
    const io = backend({
      pick_open_file: () => path,
      read_file: () => ({ ...crlfBom, text: "b" }),
      set_dirty: () => null,
    });
    const docs = createDocumentsStore();
    await docs.open();
    const first = docs.current()!.id;
    docs.edited("changed");
    path = "/d/b.txt";
    await expect(docs.open()).resolves.toBe("opened");
    expect(io.names()).not.toContain("confirm_save");
    expect(docs.current()).toMatchObject({ path: "/d/b.txt", dirty: false, text: "b" });
    expect(docs.current()!.id).toBeGreaterThan(first);
    expect(docs.document(first)).toMatchObject({ dirty: true });
    expect(get(docs).tabs.map((tab) => tab.key)).toEqual([first, docs.current()!.id]);
  });

  it("saves with the document's encoding, BOM and EOL", async () => {
    const io = backend({
      pick_open_file: () => "/d/c.txt",
      read_file: () => crlfBom,
      set_dirty: () => null,
      write_file: () => ({ size: 25, mtime: 1 }),
    });
    const docs = createDocumentsStore();
    await docs.open();
    docs.edited("caffè\nnaïve\nnuovo\n");
    await expect(docs.save("caffè\nnaïve\nnuovo\n")).resolves.toBe("saved");
    expect(io.calls.find(([c]) => c === "write_file")).toEqual([
      "write_file",
      {
        path: "/d/c.txt",
        text: "caffè\nnaïve\nnuovo\n",
        encoding: "UTF-8",
        bom: true,
        eol: "crlf",
      },
    ]);
    expect(docs.current()).toMatchObject({ dirty: false, size: 25 });
    expect(io.calls.at(-1)).toEqual(["set_dirty", { dirty: false }]);
  });

  it("stays dirty when typing continued during the save", async () => {
    let finish!: (value: unknown) => void;
    backend({
      pick_open_file: () => "/d/d.txt",
      read_file: () => ({ ...crlfBom, text: "x" }),
      set_dirty: () => null,
      write_file: () => new Promise((resolve) => (finish = resolve)),
    });
    const docs = createDocumentsStore();
    await docs.open();
    docs.edited("xy");
    const saving = docs.save("xy");
    await tick();
    docs.edited("xyz");
    finish({ size: 3, mtime: 1 });
    await expect(saving).resolves.toBe("saved");
    expect(docs.current()!.dirty).toBe(true);
    docs.edited("xy");
    expect(docs.current()!.dirty).toBe(false);
  });

  it("Save As writes to the chosen path and renames the document", async () => {
    let target: string | null = null;
    const io = backend({
      pick_open_file: () => "/d/e.txt",
      read_file: () => crlfBom,
      pick_save_file: () => target,
      set_dirty: () => null,
      write_file: () => ({ size: 5, mtime: 2 }),
    });
    const docs = createDocumentsStore();
    await docs.open();
    await expect(docs.saveAs("hello")).resolves.toBe("cancelled");
    expect(io.names()).not.toContain("write_file");
    target = "C:\\Users\\u\\copy.txt";
    await expect(docs.saveAs("hello")).resolves.toBe("saved");
    expect(io.calls.filter(([c]) => c === "pick_save_file")[0]).toEqual([
      "pick_save_file",
      { title: "Save As", suggestedName: "e.txt" },
    ]);
    expect(docs.current()).toMatchObject({ path: "C:\\Users\\u\\copy.txt", name: "copy.txt" });
    await tick();
    expect(io.events).toContain('file.dialog {"kind":"save","outcome":"cancelled"}');
    expect(io.events).toContain('file.dialog {"kind":"save","outcome":"picked"}');
  });

  it("keeps errors by code with a translated message", async () => {
    backend({
      pick_open_file: () => "/d/latin1.txt",
      read_file: () => {
        throw {
          code: "Encoding",
          message: "encoding 'klingon' is not supported",
          path: "/d/latin1.txt",
        };
      },
    });
    const docs = createDocumentsStore();
    await expect(docs.open()).resolves.toBe("failed");
    const error = get(docs).error!;
    expect(error).toEqual({
      action: "open",
      code: "Encoding",
      name: "latin1.txt",
      message: "encoding 'klingon' is not supported",
    });
    expect(errorMessage(error)).toBe(
      "Could not open latin1.txt: the text cannot be read or written in that encoding",
    );
    docs.dismissError();
    expect(get(docs).error).toBeNull();
  });

  it("a failed save keeps the document dirty and reports PermissionDenied", async () => {
    backend({
      pick_open_file: () => "/d/ro.txt",
      read_file: () => crlfBom,
      set_dirty: () => null,
      write_file: () => {
        throw { code: "PermissionDenied", message: "Permission denied (os error 13)" };
      },
    });
    const docs = createDocumentsStore();
    await docs.open();
    docs.edited("new");
    await expect(docs.save("new")).resolves.toBe("failed");
    expect(docs.current()!.dirty).toBe(true);
    expect(errorMessage(get(docs).error!)).toBe("Could not save ro.txt: permission denied");
  });

  it("binary files open read-only with a notice; large files are not shown", async () => {
    let result: ReadResult = {
      ...crlfBom,
      text: "PNG\u0000\uFFFD",
      hadErrors: true,
      isBinary: true,
    };
    const io = backend({
      pick_open_file: () => "/d/img.png",
      read_file: () => result,
      pick_save_file: () => "/d/copy.png",
    });
    const docs = createDocumentsStore();
    await expect(docs.open()).resolves.toBe("opened");
    expect(docs.current()).toMatchObject({ readOnly: true, hadErrors: true, dirty: false });
    expect(noticeMessage(get(docs).notice!)).toBe(
      "img.png looks like a binary file: it is shown read-only.",
    );
    // Never edited, saved or converted.
    const id = docs.current()!.id;
    docs.edited("changed");
    docs.setEol(id, "lf");
    expect(docs.current()!.dirty).toBe(false);
    await expect(docs.save("changed")).resolves.toBe("nothing");
    await expect(docs.saveAs("changed")).resolves.toBe("nothing");
    await expect(docs.saveWithEncoding(id, "UTF-16LE", true)).resolves.toBe("nothing");
    expect(io.names()).not.toContain("write_file");
    expect(io.names()).not.toContain("pick_save_file");
    result = { tooLarge: true, size: 300 * 1024 * 1024, limit: 256 * 1024 * 1024 };
    await expect(docs.openPath("/d/big.log")).resolves.toBe("notShown");
    expect(get(docs).notice).toEqual({
      kind: "tooLarge",
      name: "big.log",
      size: 300 * 1024 * 1024,
      limit: 256 * 1024 * 1024,
    });
  });

  it("detects the indentation on open; changing it never marks the document modified", async () => {
    const io = backend({
      read_file: () => ({ ...crlfBom, text: "{\r\n  a: 1,\r\n  b: {\r\n    c: 2\r\n  }\r\n}\r\n" }),
    });
    const docs = createDocumentsStore();
    await docs.openPath("/d/a.json");
    const id = docs.current()!.id;
    expect(docs.current()!.indentation).toEqual({ useTabs: false, size: 2 });
    docs.setIndentation(id, { useTabs: true, size: 8 });
    expect(docs.current()).toMatchObject({ indentation: { useTabs: true, size: 8 }, dirty: false });
    expect(io.events.at(-1)).toContain("editor.indentation");
    const events = io.events.length;
    docs.setIndentation(id, { useTabs: true, size: 8 });
    expect(io.events).toHaveLength(events);
    expect(io.names()).not.toContain("set_dirty");
  });

  describe("encoding and line breaks", () => {
    const cp1252: ReadResult = {
      text: "caffè\rold mac\r\nlast\r",
      encoding: "windows-1252",
      hadBom: false,
      hadErrors: false,
      eol: "cr",
      mixedEol: true,
      isBinary: false,
      size: 22,
    };

    it("keeps any encoding and normalizes CR and CRLF to LF for the editor", async () => {
      const io = backend({ read_file: () => cp1252, write_file: () => ({ size: 22, mtime: 1 }) });
      const docs = createDocumentsStore();
      await docs.openPath("/d/old.txt");
      expect(docs.current()).toMatchObject({
        encoding: "windows-1252",
        eol: "cr",
        mixedEol: true,
        text: "caffè\nold mac\nlast\n",
        dirty: false,
      });
      await docs.save("caffè\nold mac\nlast\n");
      expect(io.calls.at(-1)).toEqual([
        "write_file",
        {
          path: "/d/old.txt",
          text: "caffè\nold mac\nlast\n",
          encoding: "windows-1252",
          bom: false,
          eol: "cr",
        },
      ]);
      // Written with one kind of line break.
      expect(docs.current()!.mixedEol).toBe(false);
    });

    it("changing the line breaks makes the document modified until saved or changed back", async () => {
      const io = backend({
        read_file: () => crlfBom,
        set_dirty: () => null,
        write_file: () => ({ size: 17, mtime: 1 }),
      });
      const docs = createDocumentsStore();
      await docs.openPath("/d/a.txt");
      const id = docs.current()!.id;
      docs.setEol(id, "lf");
      expect(docs.current()).toMatchObject({ eol: "lf", dirty: true });
      docs.setEol(id, "crlf");
      expect(docs.current()!.dirty).toBe(false);
      docs.setEol(id, "cr");
      await expect(docs.save(docs.current()!.text)).resolves.toBe("saved");
      expect(lastWrite(io)![1]).toMatchObject({ eol: "cr", bom: true, encoding: "UTF-8" });
      expect(docs.current()).toMatchObject({ eol: "cr", dirty: false });
    });

    it("Save with Encoding writes the new encoding and BOM and keeps them", async () => {
      const io = backend({
        read_file: () => crlfBom,
        set_dirty: () => null,
        write_file: () => ({ size: 30, mtime: 1 }),
      });
      const docs = createDocumentsStore();
      await docs.openPath("/d/a.txt");
      const id = docs.current()!.id;
      docs.edited("edited\n");
      await expect(docs.saveWithEncoding(id, "UTF-16LE", false)).resolves.toBe("saved");
      expect(lastWrite(io)).toEqual([
        "write_file",
        { path: "/d/a.txt", text: "edited\n", encoding: "UTF-16LE", bom: false, eol: "crlf" },
      ]);
      expect(docs.current()).toMatchObject({ encoding: "UTF-16LE", bom: false, dirty: false });
      // The next plain save keeps the new encoding.
      docs.edited("again\n");
      await docs.save("again\n");
      expect(lastWrite(io)![1]).toMatchObject({ encoding: "UTF-16LE", bom: false });
    });

    it("an unrepresentable character stops Save with Encoding and changes nothing", async () => {
      backend({
        read_file: () => crlfBom,
        set_dirty: () => null,
        write_file: () => {
          throw {
            code: "Encoding",
            message: "'π' (U+03C0) at line 2, column 1 cannot be represented in windows-1252",
            path: "/d/a.txt",
          };
        },
      });
      const docs = createDocumentsStore();
      await docs.openPath("/d/a.txt");
      const id = docs.current()!.id;
      docs.edited("ok\nπ = 3.14\n");
      await expect(docs.saveWithEncoding(id, "windows-1252", false)).resolves.toBe("failed");
      expect(docs.current()).toMatchObject({ encoding: "UTF-8", bom: true, dirty: true });
      expect(errorMessage(get(docs).error!)).toBe(
        "Could not save a.txt in windows-1252: “π” (U+03C0) at line 2, column 1 cannot be represented in that encoding. Nothing was written.",
      );
    });

    it("Reopen with Encoding reads the file again in a fresh document, same tab place", async () => {
      const io = backend({
        read_file: (args) =>
          args.encoding === "windows-1252" ? { ...cp1252, mixedEol: false } : crlfBom,
      });
      const docs = createDocumentsStore();
      await docs.openPath("/d/first.txt");
      await docs.openPath("/d/a.txt");
      await docs.openPath("/d/last.txt");
      const old = docs.document(2)!;
      docs.activate(old.id);
      await expect(docs.reopenWithEncoding(old.id, "windows-1252")).resolves.toBe("reopened");
      expect(io.calls.at(-1)).toEqual([
        "read_file",
        { path: "/d/a.txt", encoding: "windows-1252", limits: { largeMb: 20, maxMb: 256 } },
      ]);
      expect(docs.document(old.id)).toBeNull();
      const state = get(docs);
      expect(state.tabs.map((tab) => tab.key)).toEqual([1, 4, 3]);
      expect(state.active).toBe(4);
      expect(docs.current()).toMatchObject({
        path: "/d/a.txt",
        encoding: "windows-1252",
        dirty: false,
      });
    });

    it("Reopen with Encoding asks first for a dirty document: Cancel, Don't Save, Save", async () => {
      let choice = "cancel";
      const io = backend({
        read_file: () => crlfBom,
        set_dirty: () => null,
        confirm_save: () => choice,
        write_file: () => ({ size: 3, mtime: 1 }),
      });
      const docs = createDocumentsStore();
      await docs.openPath("/d/a.txt");
      let id = docs.current()!.id;
      docs.edited("new");
      await expect(docs.reopenWithEncoding(id, "UTF-8")).resolves.toBe("cancelled");
      expect(docs.current()).toMatchObject({ id, dirty: true });
      expect(io.events.at(-1)).toContain("file.reopen");

      choice = "discard";
      await expect(docs.reopenWithEncoding(id, "UTF-8")).resolves.toBe("reopened");
      expect(io.names()).not.toContain("write_file");
      id = docs.current()!.id;
      expect(docs.current()!.dirty).toBe(false);

      choice = "save";
      docs.edited("saved first");
      await expect(docs.reopenWithEncoding(id, "UTF-8")).resolves.toBe("reopened");
      const names = io.names();
      expect(names.lastIndexOf("write_file")).toBeLessThan(names.lastIndexOf("read_file"));
      expect(io.calls.find(([c]) => c === "write_file")![1]).toMatchObject({ text: "saved first" });
    });

    it("a failed reopen keeps the document and shows the error", async () => {
      let fail = false;
      backend({
        read_file: () => {
          if (fail) throw { code: "Encoding", message: "encoding 'x' is not supported" };
          return crlfBom;
        },
      });
      const docs = createDocumentsStore();
      await docs.openPath("/d/a.txt");
      const id = docs.current()!.id;
      fail = true;
      await expect(docs.reopenWithEncoding(id, "x")).resolves.toBe("failed");
      expect(docs.current()!.id).toBe(id);
      expect(get(docs).error).toMatchObject({ action: "open", code: "Encoding", name: "a.txt" });
    });
  });

  it("without a document, save does nothing; unknown rejections are Internal", async () => {
    backend({
      pick_open_file: () => {
        throw new Error("dialog crashed");
      },
    });
    const docs = createDocumentsStore();
    await expect(docs.save("x")).resolves.toBe("nothing");
    await expect(docs.saveAs("x")).resolves.toBe("nothing");
    await expect(docs.open()).resolves.toBe("failed");
    expect(get(docs).error).toMatchObject({ code: "Internal", message: "dialog crashed" });
    expect(baseName("/a/b/c.md")).toBe("c.md");
    expect(baseName("C:\\x\\y.txt")).toBe("y.txt");
  });

  it("every IPC error code has a translated reason (documents)", () => {
    const codes: IpcErrorCode[] = [
      "NotFound",
      "PermissionDenied",
      "OutOfScope",
      "Exists",
      "InvalidName",
      "Encoding",
      "Io",
      "Pty",
      "Internal",
    ];
    for (const code of codes) expect(t(`error.${code}`)).not.toBe(`error.${code}`);
  });

  describe("openPath", () => {
    const notFound = () => Promise.reject({ code: "NotFound", message: "missing" });

    it("reads the path without the dialog", async () => {
      const io = backend({ read_file: () => crlfBom });
      const docs = createDocumentsStore();
      await expect(docs.openPath("/data/settings.json")).resolves.toBe("opened");
      expect(io.names()).toEqual(["read_file"]);
      expect(io.calls[0]![1]).toMatchObject({ path: "/data/settings.json" });
      expect(docs.current()).toMatchObject({ path: "/data/settings.json", name: "settings.json" });
    });

    it("creates a missing file once, then reads it", async () => {
      let exists = false;
      const io = backend({ read_file: () => (exists ? { ...crlfBom, text: "{}\n" } : notFound()) });
      const docs = createDocumentsStore();
      const create = async () => {
        exists = true;
      };
      await expect(docs.openPath("/data/settings.json", { create })).resolves.toBe("opened");
      expect(io.names()).toEqual(["read_file", "read_file"]);
      expect(docs.current()!.text).toBe("{}\n");
    });

    it("reports a missing file when there is no create, or other errors without creating", async () => {
      backend({ read_file: notFound });
      const docs = createDocumentsStore();
      await expect(docs.openPath("/data/x.json")).resolves.toBe("failed");
      expect(get(docs).error).toMatchObject({ action: "open", code: "NotFound", name: "x.json" });
      backend({ read_file: () => Promise.reject({ code: "PermissionDenied", message: "no" }) });
      let created = 0;
      const create = async () => {
        created++;
      };
      await expect(docs.openPath("/data/x.json", { create })).resolves.toBe("failed");
      expect(created).toBe(0);
    });

    it("activates a path that is already open instead of reading it again", async () => {
      const io = backend({ read_file: () => crlfBom, set_dirty: () => null });
      const docs = createDocumentsStore();
      await docs.openPath("/a.txt");
      const a = docs.current()!.id;
      docs.edited("changed");
      await docs.openPath("/data/settings.json");
      await expect(docs.openPath("/a.txt")).resolves.toBe("opened");
      expect(io.names().filter((c) => c === "read_file")).toHaveLength(2);
      expect(docs.current()).toMatchObject({ id: a, dirty: true });
    });
  });
});

describe("the language after a save in place (m1-suggest-save-format CR-001)", () => {
  afterEach(() => associations.set({}));

  const empty: ReadResult = { ...crlfBom, text: "", hadBom: false, eol: "lf", size: 0 };
  const languageEvents = (io: ReturnType<typeof backend>) =>
    io.events.filter((e) => e.startsWith("doc.language"));

  async function opened(path: string) {
    const io = backend({
      read_file: () => empty,
      write_file: (args) => ({ size: String(args.text).length }),
      set_dirty: () => null,
    });
    const docs = createDocumentsStore();
    await docs.openPath(path);
    await tick();
    return { io, docs };
  }

  it("a file opened empty and filled with JSON becomes JSON; logged only when it changes", async () => {
    const { io, docs } = await opened("/w/data");
    expect(docs.current()).toMatchObject({ language: "text", languageBy: "plain" });
    docs.edited('{"a": 1}');
    expect(docs.current()!.language).toBe("text");
    await expect(docs.save('{"a": 1}')).resolves.toBe("saved");
    expect(docs.current()).toMatchObject({ language: "json", languageBy: "sniff", dirty: false });
    await docs.save('{"a": 2}');
    await tick();
    expect(languageEvents(io)).toEqual([
      'doc.language {"id":"text","by":"plain"}',
      'doc.language {"id":"json","by":"sniff"}',
    ]);
  });

  it("a session choice stays, also one made while the file is being written", async () => {
    const { docs } = await opened("/w/data");
    const id = docs.current()!.id;
    docs.setLanguageOverride(id, "python");
    await docs.save('{"a": 1}');
    expect(docs.current()).toMatchObject({ language: "python", languageOverride: "python" });
    docs.setLanguageOverride(id, null);
    const saving = docs.save('{"a": 2}');
    docs.setLanguageOverride(id, "ruby");
    await saving;
    expect(docs.current()).toMatchObject({ language: "ruby", languageOverride: "ruby" });
  });

  it("an association and a known extension stay", async () => {
    associations.set({ "*.conf": "python" });
    const mapped = await opened("/w/app.conf");
    await mapped.docs.save('{"a": 1}');
    expect(mapped.docs.current()).toMatchObject({ language: "python", languageOverride: null });
    const named = await opened("/w/main.py");
    await named.docs.save('{"a": 1}');
    expect(named.docs.current()).toMatchObject({ language: "python", languageBy: "extension" });
  });
});

describe("one save at a time per document (m0-editor-core CR-001)", () => {
  type Pending = { args: Args; done: () => void; fail: (code: IpcErrorCode) => void };

  /** A document "a" at /w/a.txt whose writes wait until the test ends them. */
  async function opened() {
    const pending: Pending[] = [];
    const io = backend({
      read_file: () => ({ ...crlfBom, text: "a", hadBom: false, eol: "lf", size: 1 }),
      write_file: (args) =>
        new Promise((resolve, reject) =>
          pending.push({
            args,
            done: () => resolve({ size: String(args.text).length }),
            fail: (code) => reject({ code, message: "no" }),
          }),
        ),
      pick_save_file: () => "/w/b.txt",
      set_dirty: () => null,
    });
    const docs = createDocumentsStore();
    await docs.openPath("/w/a.txt");
    const save = (text: string) => {
      docs.edited(text);
      return docs.save(text);
    };
    const written = () => pending.map(({ args }) => `${String(args.path)}: ${String(args.text)}`);
    return { io, docs, pending, save, written };
  }

  it("the second save starts after the first; the newest text is the last written", async () => {
    const { docs, pending, save, written } = await opened();
    const first = save("one");
    const second = save("two");
    await tick();
    expect(written()).toEqual(["/w/a.txt: one"]);
    pending[0]!.done();
    await expect(first).resolves.toBe("saved");
    await tick();
    expect(written()).toEqual(["/w/a.txt: one", "/w/a.txt: two"]);
    expect(docs.current()!.dirty).toBe(true);
    pending[1]!.done();
    await expect(second).resolves.toBe("saved");
    expect(docs.current()!.dirty).toBe(false);
  });

  it("five quick saves make two writes, the second with the latest text", async () => {
    const { docs, pending, save, written } = await opened();
    const saves = ["1", "2", "3", "4", "5"].map(save);
    await tick();
    docs.edited("5 and more"); // typed while the save waits
    pending[0]!.done();
    await tick();
    pending[1]!.done();
    await expect(Promise.all(saves)).resolves.toEqual(Array(5).fill("saved"));
    expect(written()).toEqual(["/w/a.txt: 1", "/w/a.txt: 5 and more"]);
    expect(docs.current()!.dirty).toBe(false);
  });

  it("a failed save reports its error and the next one still runs", async () => {
    const { docs, pending, save } = await opened();
    const first = save("one");
    const second = save("two");
    await tick();
    pending[0]!.fail("PermissionDenied");
    await expect(first).resolves.toBe("failed");
    expect(docs.current()!.dirty).toBe(true);
    expect(get(docs).error).toMatchObject({ action: "save", code: "PermissionDenied" });
    await tick();
    pending[1]!.done();
    await expect(second).resolves.toBe("saved");
    expect(get(docs).error).toBeNull();
    expect(docs.current()!.dirty).toBe(false);
  });

  it("Save As and Save with Encoding wait their turn and are not joined by a plain save", async () => {
    const { docs, pending, save, written } = await opened();
    const id = docs.current()!.id;
    const all = [save("one"), docs.saveAs("one"), docs.saveWithEncoding(id, "UTF-16LE", true)];
    await tick(); // the Save As dialog answers
    all.push(save("two"));
    for (let i = 0; i < 4; i++) {
      await tick();
      expect(pending).toHaveLength(i + 1);
      pending[i]!.done();
    }
    await expect(Promise.all(all)).resolves.toEqual(Array(4).fill("saved"));
    // Every save after Save As goes to the new file.
    expect(written()[0]).toBe("/w/a.txt: one");
    expect(written().at(-1)).toBe("/w/b.txt: two");
    expect(docs.current()).toMatchObject({ path: "/w/b.txt", encoding: "UTF-16LE", bom: true });
  });

  it("a save asked for before the tab was closed is still written", async () => {
    const { docs, pending, save, written } = await opened();
    const first = save("one");
    const second = save("two");
    docs.edited("a"); // as on disk when opened: the tab closes without asking
    await expect(docs.close(docs.current()!.id)).resolves.toBe("closed");
    pending[0]!.done();
    await first;
    await tick();
    expect(written()).toEqual(["/w/a.txt: one", "/w/a.txt: two"]);
    pending[1]!.done();
    await expect(second).resolves.toBe("saved");
  });

  it("two documents do not wait for each other", async () => {
    const { docs, pending, save, written } = await opened();
    const first = save("one");
    await docs.openPath("/w/c.txt");
    const other = save("other");
    await tick();
    expect(written()).toEqual(["/w/a.txt: one", "/w/c.txt: other"]);
    pending.forEach(({ done }) => done());
    await expect(Promise.all([first, other])).resolves.toEqual(["saved", "saved"]);
  });
});
