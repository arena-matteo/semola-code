import { afterEach, describe, expect, it } from "vitest";
import { writable } from "svelte/store";
import {
  DEFAULT_WATCH_EXCLUDE,
  folderOf,
  refreshTree,
  setWatchExclude,
  startWatchSync,
  watchExclude,
  withAliases,
} from "./watch";
import { createExplorerTree } from "../lib/explorer/tree";
import type { Batch, DirEntry, Listing } from "../lib/ipc/types";
import type { DocumentsState, OpenDocument } from "../lib/editor/documents";
import type { WorkspaceState } from "../lib/workspace/workspace";

afterEach(() => setWatchExclude(DEFAULT_WATCH_EXCLUDE));

const dir = (path: string): DirEntry => ({
  name: path.slice(path.lastIndexOf("/") + 1),
  path,
  kind: "dir",
  target: null,
  hidden: false,
});
const file = (path: string): DirEntry => ({ ...dir(path), kind: "file" });

describe("watchExclude", () => {
  it("keeps folder names only, and falls back to the default", () => {
    expect(watchExclude([" .git ", "", 3, "a/b", "dist", "dist"])).toEqual([".git", "dist"]);
    expect(watchExclude("node_modules")).toEqual(DEFAULT_WATCH_EXCLUDE);
    expect(watchExclude([])).toEqual([]);
    expect(folderOf("/w/a/b.txt")).toBe("/w/a");
    expect(folderOf("C:\\w\\b.txt")).toBe("C:\\w");
  });
});

describe("withAliases", () => {
  const batch = (...paths: string[]): Batch => ({
    changes: paths.map((path) => ({ path, kind: "modified" })),
    rescan: false,
  });
  it("adds each change under a canonical path under the given path too", () => {
    const aliases: [string, string][] = [
      ["/home/u/link", "/data/real"],
      ["/home/u/link/sub", "/data/other"],
      ["C:\\w", "\\\\?\\C:\\w"],
      ["/home/u/f.txt", "/data/files/f.txt"],
    ];
    expect(
      withAliases(
        batch(
          "/data/real/a.txt",
          "/data/real",
          "/data/other/b.txt",
          "/data/realm/c.txt",
          "\\\\?\\C:\\w\\x.txt",
          "/data/files/f.txt",
          "/elsewhere/d.txt",
        ),
        aliases,
      ).changes.map((c) => c.path),
    ).toEqual([
      "/data/real/a.txt",
      "/data/real",
      "/data/other/b.txt",
      "/data/realm/c.txt",
      "\\\\?\\C:\\w\\x.txt",
      "/data/files/f.txt",
      "/elsewhere/d.txt",
      "/home/u/link/a.txt",
      "/home/u/link",
      "/home/u/link/sub/b.txt",
      "C:\\w\\x.txt",
      "/home/u/f.txt",
    ]);
    const same = batch("/a/b");
    expect(withAliases(same, [])).toBe(same);
    expect(withAliases(same, aliases)).toBe(same);
    // The longest canonical prefix wins.
    expect(
      withAliases(batch("/data/real/in/x"), [
        ["/g1", "/data/real"],
        ["/g2", "/data/real/in"],
      ]).changes.map((c) => c.path),
    ).toEqual(["/data/real/in/x", "/g2/x"]);
  });
});

describe("refreshTree", () => {
  it("lists again the listed folders holding a change, everything on a rescan", async () => {
    const disk: Record<string, DirEntry[]> = {
      "/w": [dir("/w/src"), file("/w/a.txt")],
      "/w/src": [file("/w/src/m.ts")],
      "/w/lib": [],
    };
    const listed: string[] = [];
    const tree = createExplorerTree((path): Promise<Listing> => {
      listed.push(path);
      return Promise.resolve({ path, entries: disk[path] ?? [], skipped: 0 });
    });
    tree.setRoots([{ path: "/w", name: null, exists: true }], () => "w");
    await tree.expand("/w");
    listed.length = 0;
    disk["/w"]!.push(file("/w/b.txt"));
    // /w is listed, /w/src is not (never expanded): only /w is listed again.
    const batch: Batch = {
      changes: [
        { path: "/w/b.txt", kind: "created" },
        { path: "/w/src/m.ts", kind: "modified" },
      ],
      rescan: false,
    };
    await refreshTree(tree, batch);
    expect(listed).toEqual(["/w"]);
    expect(tree.state().nodes.has("/w/b.txt")).toBe(true);
    await tree.expand("/w/src");
    listed.length = 0;
    await refreshTree(tree, { changes: [], rescan: true });
    expect(listed).toEqual(["/w", "/w/src"]);
  });
});

describe("startWatchSync", () => {
  const doc = (id: number, path: string) => ({ id, path }) as unknown as OpenDocument;
  const docsState = (paths: string[]): DocumentsState =>
    ({
      tabs: paths.map((p, i) => ({ kind: "document", key: i, doc: doc(i, p) })),
      active: null,
      current: null,
      notice: null,
      error: null,
    }) as unknown as DocumentsState;
  const wsState = (folders: [string, boolean][]): WorkspaceState => ({
    file: null,
    folders: folders.map(([path, exists]) => ({ path, name: null, exists })),
    raw: {},
    error: null,
  });

  it("does not watch untitled documents: they have no path (m1-untitled-files)", () => {
    const sent: string[][] = [];
    const stop = startWatchSync(
      {
        workspace: writable(wsState([])),
        documents: writable(docsState(["", "/w/a.txt", ""])),
        tree: createExplorerTree(() => Promise.resolve({ path: "", entries: [], skipped: 0 })),
      },
      (_roots, files) => {
        sent.push(files);
        return Promise.resolve({ roots: 0, files: 0, ignored: 0, polled: 0, aliases: [] });
      },
      () => Promise.resolve(() => undefined),
    );
    stop();
    expect(sent.at(-1)).toEqual(["/w/a.txt"]);
    expect(sent.flat()).not.toContain("");
  });

  it("sends the open folders and files when they change, and hands the batches on", async () => {
    const workspace = writable(wsState([]));
    const documents = writable(docsState([]));
    const tree = createExplorerTree(() => Promise.resolve({ path: "", entries: [], skipped: 0 }));
    const sent: [string[], string[], string[]][] = [];
    let handler: ((b: Batch) => void) | null = null;
    const batches: Batch[] = [];
    let aliases: [string, string][] = [];
    const stop = startWatchSync(
      { workspace, documents, tree, onBatch: (b) => batches.push(b) },
      (roots, files, exclude) => {
        sent.push([roots, files, exclude]);
        return Promise.resolve({ roots: 0, files: 0, ignored: 0, polled: 0, aliases });
      },
      (h) => {
        handler = h;
        return Promise.resolve(() => (handler = null));
      },
    );
    expect(sent).toEqual([[[], [], DEFAULT_WATCH_EXCLUDE]]);
    // A missing folder is not watched; the same set is not sent twice.
    workspace.set(
      wsState([
        ["/w", true],
        ["/gone", false],
      ]),
    );
    workspace.set(
      wsState([
        ["/w", true],
        ["/gone", false],
      ]),
    );
    documents.set(docsState(["/x/b.txt", "/w/a.txt", "/x/b.txt"]));
    setWatchExclude([".git"]);
    expect(sent.slice(1)).toEqual([
      [["/w"], [], DEFAULT_WATCH_EXCLUDE],
      [["/w"], ["/w/a.txt", "/x/b.txt"], DEFAULT_WATCH_EXCLUDE],
      [["/w"], ["/w/a.txt", "/x/b.txt"], [".git"]],
    ]);
    await Promise.resolve();
    const batch: Batch = { changes: [{ path: "/w/a.txt", kind: "modified" }], rescan: false };
    handler!(batch);
    expect(batches).toEqual([batch]);
    // The answer's aliases apply to the batches that follow.
    aliases = [["/w", "/real/w"]];
    documents.set(docsState(["/w/a.txt"]));
    await Promise.resolve();
    await Promise.resolve();
    handler!({ changes: [{ path: "/real/w/a.txt", kind: "removed" }], rescan: false });
    expect(batches.at(-1)!.changes).toEqual([
      { path: "/real/w/a.txt", kind: "removed" },
      { path: "/w/a.txt", kind: "removed" },
    ]);
    stop();
    expect(handler).toBeNull();
    setWatchExclude(["dist"]);
    expect(sent).toHaveLength(5);
  });
});
