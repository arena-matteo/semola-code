import { afterEach, describe, expect, it } from "vitest";
import { writable } from "svelte/store";
import {
  DEFAULT_WATCH_EXCLUDE,
  folderOf,
  refreshTree,
  setWatchExclude,
  startWatchSync,
  watchExclude,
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

  it("sends the open folders and files when they change, and hands the batches on", async () => {
    const workspace = writable(wsState([]));
    const documents = writable(docsState([]));
    const tree = createExplorerTree(() => Promise.resolve({ path: "", entries: [], skipped: 0 }));
    const sent: [string[], string[], string[]][] = [];
    let handler: ((b: Batch) => void) | null = null;
    const batches: Batch[] = [];
    const stop = startWatchSync(
      { workspace, documents, tree, onBatch: (b) => batches.push(b) },
      (roots, files, exclude) => {
        sent.push([roots, files, exclude]);
        return Promise.resolve({ roots: 0, files: 0, ignored: 0, polled: 0 });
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
    stop();
    expect(handler).toBeNull();
    setWatchExclude(["dist"]);
    expect(sent).toHaveLength(4);
  });
});
