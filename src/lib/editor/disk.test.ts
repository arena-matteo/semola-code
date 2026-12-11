// Changes on disk to open documents (m1-file-watching, THINK decisions 4 and 5).
import { afterEach, describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createDocumentsStore } from "./documents";
import type { IpcErrorCode, ReadResult } from "../ipc/types";

type Args = Record<string, unknown>;

/** A fake disk: path → text (missing = deleted); records reads, writes and logged events. */
function disk(files: Record<string, string>, large: string[] = []) {
  const reads: string[] = [];
  const events: [string, unknown][] = [];
  const fail = (code: IpcErrorCode) => {
    throw { code, message: code };
  };
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Args;
    if (cmd === "plugin:log|log") {
      const message = String(args.message);
      const space = message.indexOf(" ");
      events.push([message.slice(0, space), JSON.parse(message.slice(space + 1))]);
      return null;
    }
    const path = String(args.path);
    if (cmd === "read_file") {
      reads.push(path);
      if (!(path in files)) return fail("NotFound");
      if (large.includes(path)) {
        return { large: true, id: 1, size: 30, encoding: "UTF-8", hadBom: false, isBinary: false };
      }
      const text = files[path]!;
      const result: ReadResult = {
        text,
        encoding: "UTF-8",
        hadBom: false,
        eol: "lf",
        isBinary: false,
        hadErrors: false,
        mixedEol: false,
        size: text.length,
      };
      return result;
    }
    if (cmd === "read_file_chunk") {
      return {
        text: "big\n",
        done: true,
        bytesRead: 30,
        size: 30,
        eol: "lf",
        mixedEol: false,
        hadErrors: false,
      };
    }
    if (cmd === "write_file") {
      files[path] = String(args.text);
      return { size: String(args.text).length };
    }
    if (cmd === "set_dirty" || cmd === "close_large_read") return null;
    throw new Error(`unexpected command ${cmd}`);
  });
  return { files, reads, events };
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};

afterEach(() => clearMocks());

describe("changes on disk", () => {
  it("reads a clean document again, keeping its place, and ignores its own saves", async () => {
    const fs = disk({ "/w/a.txt": "one\n", "/w/b.txt": "b\n" });
    const docs = createDocumentsStore();
    await docs.openPath("/w/a.txt");
    await docs.openPath("/w/b.txt");
    const first = get(docs).tabs[0]!.key as number;
    fs.files["/w/a.txt"] = "one\ntwo\n";
    await docs.filesChanged([{ path: "/w/a.txt", kind: "modified" }]);
    const [a, b] = get(docs).tabs.map((t) => (t.kind === "document" ? t.doc : null));
    expect(a).toMatchObject({ path: "/w/a.txt", text: "one\ntwo\n", dirty: false, disk: null });
    expect(a!.replaces).toBe(first);
    expect(a!.id).not.toBe(first);
    expect(b!.path).toBe("/w/b.txt");
    expect(get(docs).current!.path).toBe("/w/b.txt");
    expect(fs.events).toContainEqual(["doc.reload", { reason: "external", outcome: "reloaded" }]);
    // Its own save: the disk text is the saved one, nothing happens.
    docs.edited("b2\n");
    await docs.save("b2\n");
    const id = get(docs).current!.id;
    await docs.filesChanged([{ path: "/w/b.txt", kind: "modified" }]);
    expect(get(docs).current).toMatchObject({ id, disk: null, diskBar: false });
    // A path not open is ignored.
    const reads = fs.reads.length;
    await docs.filesChanged([{ path: "/w/other.txt", kind: "modified" }]);
    expect(fs.reads).toHaveLength(reads);
  });

  it("shows the bar for a dirty document: Keep mine keeps the edits, Reload drops them", async () => {
    const fs = disk({ "/w/a.txt": "one\n" });
    const docs = createDocumentsStore();
    await docs.openPath("/w/a.txt");
    docs.edited("mine\n");
    const id = get(docs).current!.id;
    fs.files["/w/a.txt"] = "theirs\n";
    await docs.filesChanged([{ path: "/w/a.txt", kind: "modified" }]);
    expect(get(docs).current).toMatchObject({ id, dirty: true, disk: "changed", diskBar: true });
    expect(fs.events).toContainEqual(["doc.externalChange", { dirty: true }]);
    docs.keepMine(id);
    expect(get(docs).current).toMatchObject({ id, dirty: true, disk: null, diskBar: false });
    expect(fs.events).toContainEqual(["doc.externalChange", { choice: "keep" }]);
    // Saving writes over the disk.
    await docs.save("mine\n");
    expect(fs.files["/w/a.txt"]).toBe("mine\n");
    // Changed again, then Reload: the disk text, not modified, the cursor kept.
    docs.edited("mine 2\n");
    fs.files["/w/a.txt"] = "theirs 2\n";
    await docs.filesChanged([{ path: "/w/a.txt", kind: "modified" }]);
    expect(get(docs).current!.disk).toBe("changed");
    await expect(docs.reload(id)).resolves.toBe("reopened");
    expect(get(docs).current).toMatchObject({
      text: "theirs 2\n",
      dirty: false,
      disk: null,
      replaces: id,
    });
    expect(fs.events).toContainEqual([
      "doc.reload",
      { reason: "user", outcome: "reopened", dirty: true },
    ]);
  });

  it("marks a deleted file; Dismiss hides the bar, Save creates it again", async () => {
    const fs = disk({ "/w/a.txt": "one\n" });
    const docs = createDocumentsStore();
    await docs.openPath("/w/a.txt");
    const id = get(docs).current!.id;
    delete fs.files["/w/a.txt"];
    await docs.filesChanged([{ path: "/w/a.txt", kind: "removed" }]);
    expect(get(docs).current).toMatchObject({ id, text: "one\n", disk: "deleted", diskBar: true });
    expect(fs.events).toContainEqual(["doc.deleted", { dirty: false }]);
    docs.keepMine(id);
    expect(get(docs).current).toMatchObject({ disk: "deleted", diskBar: false });
    await expect(docs.save("one\n")).resolves.toBe("saved");
    expect(fs.files["/w/a.txt"]).toBe("one\n");
    expect(get(docs).current).toMatchObject({ id, disk: null, diskBar: false });
    await docs.filesChanged([{ path: "/w/a.txt", kind: "created" }]);
    expect(get(docs).current).toMatchObject({ id, disk: null });
  });

  it("a deleted file created again counts as modified; the last change of a path counts", async () => {
    const fs = disk({ "/w/a.txt": "one\n", "/w/b.txt": "b\n" });
    const docs = createDocumentsStore();
    await docs.openPath("/w/a.txt");
    await docs.openPath("/w/b.txt");
    delete fs.files["/w/a.txt"];
    await docs.filesChanged([{ path: "/w/a.txt", kind: "removed" }]);
    fs.files["/w/a.txt"] = "new\n";
    // An editor's atomic save: removed then created in one batch.
    await docs.filesChanged([
      { path: "/w/a.txt", kind: "removed" },
      { path: "/w/a.txt", kind: "created" },
    ]);
    const a = get(docs).tabs[0]!;
    expect(a.kind === "document" && a.doc).toMatchObject({ text: "new\n", disk: null });
    // A rescan checks every document: a file gone is marked deleted.
    delete fs.files["/w/b.txt"];
    await docs.filesChanged([], true);
    expect(get(docs).current).toMatchObject({ path: "/w/b.txt", disk: "deleted" });
  });

  it("a large document is not read again by itself: the bar offers Reload", async () => {
    const fs = disk({ "/w/big.log": "" }, ["/w/big.log"]);
    const docs = createDocumentsStore();
    await docs.openPath("/w/big.log");
    await settle();
    const id = get(docs).current!.id;
    expect(get(docs).current!.large).toEqual({ loading: false, loaded: 30 });
    const reads = fs.reads.length;
    await docs.filesChanged([{ path: "/w/big.log", kind: "modified" }]);
    expect(fs.reads).toHaveLength(reads);
    expect(get(docs).current).toMatchObject({ id, disk: "changed", diskBar: true });
    expect(fs.events).toContainEqual(["doc.externalChange", { dirty: false, large: true }]);
    await docs.reload(id);
    await settle();
    expect(get(docs).current).toMatchObject({ disk: null, large: { loading: false } });
    expect(get(docs).current!.id).not.toBe(id);
  });
});
