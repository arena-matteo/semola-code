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
  encoding: "utf-8",
  hadBom: true,
  eol: "crlf",
  isBinary: false,
  size: 19,
};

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
      encoding: "utf-8",
      bom: true,
      eol: "crlf",
      size: 19,
      text: "caffè\nnaïve\n",
      dirty: false,
    });
    expect(io.calls).toEqual([
      ["pick_open_file", { title: "Open File" }],
      ["read_file", { path: "/home/u/notes.txt" }],
    ]);
    await tick();
    expect(io.events).toEqual(['file.dialog {"kind":"open","outcome":"picked"}']);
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
      ["set_dirty", { dirty: false, prompt: discardPrompt("a.txt") }],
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

  it("asks before replacing a dirty document", async () => {
    let discard = false;
    const io = backend({
      pick_open_file: () => "/d/b.txt",
      read_file: () => ({ ...crlfBom, text: "b" }),
      set_dirty: () => null,
      confirm_discard: () => discard,
    });
    const docs = createDocumentsStore();
    await docs.open();
    docs.edited("changed");
    await expect(docs.open()).resolves.toBe("cancelled");
    expect(docs.current()!.dirty).toBe(true);
    expect(io.names().slice(-1)).toEqual(["confirm_discard"]);
    discard = true;
    const firstId = docs.current()!.id;
    await expect(docs.open()).resolves.toBe("opened");
    expect(docs.current()).toMatchObject({ dirty: false, text: "b" });
    expect(docs.current()!.id).toBeGreaterThan(firstId);
    expect(io.names().slice(-4)).toEqual([
      "confirm_discard",
      "pick_open_file",
      "read_file",
      "set_dirty",
    ]);
    expect(io.calls.at(-1)).toEqual(["set_dirty", { dirty: false }]);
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
        encoding: "utf-8",
        bom: true,
        eol: "crlf",
      },
    ]);
    expect(docs.current()).toMatchObject({ dirty: false, size: 25 });
    expect(io.calls.at(-1)).toEqual([
      "set_dirty",
      { dirty: false, prompt: discardPrompt("c.txt") },
    ]);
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
        throw { code: "Encoding", message: "not valid UTF-8 at byte 4", path: "/d/latin1.txt" };
      },
    });
    const docs = createDocumentsStore();
    await expect(docs.open()).resolves.toBe("failed");
    const error = get(docs).error!;
    expect(error).toEqual({
      action: "open",
      code: "Encoding",
      name: "latin1.txt",
      message: "not valid UTF-8 at byte 4",
    });
    expect(errorMessage(error)).toBe(
      "Could not open latin1.txt: it is not UTF-8 text (other encodings arrive later)",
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

  it("binary and large files are not shown, with a notice", async () => {
    let result: ReadResult = { ...crlfBom, text: "", isBinary: true };
    backend({ pick_open_file: () => "/d/img.png", read_file: () => result });
    const docs = createDocumentsStore();
    await expect(docs.open()).resolves.toBe("notShown");
    expect(docs.current()).toBeNull();
    expect(noticeMessage(get(docs).notice!)).toBe(
      "img.png looks like a binary file and is not shown.",
    );
    result = { largeFile: true, size: 20_000_000 };
    await docs.open();
    expect(get(docs).notice).toEqual({ kind: "largeFile", name: "img.png" });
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

    it("asks before discarding unsaved changes", async () => {
      const io = backend({
        read_file: () => crlfBom,
        set_dirty: () => null,
        confirm_discard: () => false,
      });
      const docs = createDocumentsStore();
      await docs.openPath("/a.txt");
      docs.edited("changed");
      await expect(docs.openPath("/data/settings.json")).resolves.toBe("cancelled");
      expect(io.names().slice(-1)).toEqual(["confirm_discard"]);
      expect(docs.current()!.path).toBe("/a.txt");
    });
  });
});
