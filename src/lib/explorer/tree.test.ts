// The explorer tree model (m1-explorer-multiroot, THINK decision 4) with a fake list_dir.
import { describe, expect, it } from "vitest";
import { baseName, createExplorerTree, isInside, treeKey, typeAhead, type Row } from "./tree";
import type { DirEntry, Listing, WorkspaceFolder } from "../ipc/types";

const dir = (path: string, extra: Partial<DirEntry> = {}): DirEntry => ({
  name: path.slice(path.lastIndexOf("/") + 1),
  path,
  kind: "dir",
  target: null,
  hidden: false,
  ...extra,
});
const file = (path: string, extra: Partial<DirEntry> = {}) => dir(path, { kind: "file", ...extra });

/** A fake disk: folder → entries; records the listed folders. */
function disk(tree: Record<string, DirEntry[]>) {
  const listed: string[] = [];
  const list = (path: string): Promise<Listing> => {
    listed.push(path);
    const entries = tree[path];
    if (!entries) return Promise.reject({ code: "NotFound", message: "gone", path });
    return Promise.resolve({ path, entries, skipped: path === "/a" ? 1 : 0 });
  };
  return { list, listed, tree };
}

const roots: WorkspaceFolder[] = [
  { path: "/a", name: null, exists: true },
  { path: "/b", name: "Bee", exists: true },
  { path: "/gone", name: null, exists: false },
];
const name = (f: WorkspaceFolder) => f.name ?? f.path.slice(1);
const paths = (rows: Row[]) => rows.map((r) => `${"  ".repeat(r.depth)}${r.name}`);

function fixture() {
  const d = disk({
    "/a": [
      dir("/a/src"),
      dir("/a/.git", { hidden: true }),
      dir("/a/link-dir", { kind: "symlink", target: "dir" }),
      file("/a/.env", { hidden: true }),
      // Never in the rows, also with the hidden files shown.
      file("/a/.DS_Store", { hidden: true }),
      file("/a/readme.md"),
      file("/a/out", { kind: "symlink", target: "outside" }),
      file("/a/to-file", { kind: "symlink", target: "file" }),
    ],
    "/a/src": [dir("/a/src/deep"), file("/a/src/main.ts")],
    "/a/src/deep": [file("/a/src/deep/x.ts")],
    "/a/link-dir": [],
    "/b": [file("/b/b.txt")],
  });
  const tree = createExplorerTree(d.list);
  tree.setRoots(roots, name);
  return { d, tree };
}

describe("explorer tree", () => {
  it("lists a folder once when first expanded, and flattens the visible rows", async () => {
    const { d, tree } = fixture();
    expect(paths(tree.rows(true))).toEqual(["a", "Bee", "gone"]);
    await tree.expand("/a");
    await tree.expand("/a"); // listed once
    expect(d.listed).toEqual(["/a"]);
    expect(paths(tree.rows(true))).toEqual([
      "a",
      "  src",
      "  .git",
      "  link-dir",
      "  .env",
      "  readme.md",
      "  out",
      "  to-file",
      "Bee",
      "gone",
    ]);
    expect(paths(tree.rows(false))).toEqual([
      "a",
      "  src",
      "  link-dir",
      "  readme.md",
      "  out",
      "  to-file",
      "Bee",
      "gone",
    ]);
    const rows = tree.rows(true);
    const row = (n: string) => rows.find((r) => r.name === n)!;
    expect(row("a")).toMatchObject({ isRoot: true, expandable: true, expanded: true, depth: 0 });
    expect(row("link-dir")).toMatchObject({ kind: "link", expandable: true, openable: false });
    expect(row("out")).toMatchObject({ kind: "link", openable: false, unreachable: true });
    expect(row("to-file")).toMatchObject({ kind: "link", openable: true, unreachable: false });
    expect(row("readme.md")).toMatchObject({ kind: "file", openable: true, index: 5, siblings: 7 });
    expect(row("gone")).toMatchObject({ unreachable: true, expandable: false });
    expect(tree.state().nodes.get("/a")!.skipped).toBe(1);
    // A missing root is never listed.
    await tree.expand("/gone");
    await tree.expand("/a/readme.md");
    expect(d.listed).toEqual(["/a"]);
  });

  it("collapses, toggles, collapses all, and keeps expansion when roots change", async () => {
    const { d, tree } = fixture();
    await tree.expand("/a");
    await tree.expand("/a/src");
    tree.collapse("/a");
    expect(paths(tree.rows(true))).toEqual(["a", "Bee", "gone"]);
    await tree.toggle("/a");
    expect(paths(tree.rows(false))).toContain("    main.ts");
    expect(d.listed).toEqual(["/a", "/a/src"]);
    // Removing Bee keeps /a as it was; a new root starts collapsed.
    tree.setRoots([roots[0]!, { path: "/c", name: null, exists: true }], name);
    expect(paths(tree.rows(false)).slice(0, 3)).toEqual(["a", "  src", "    deep"]);
    expect(tree.state().roots).toEqual(["/a", "/c"]);
    tree.collapseAll();
    expect(paths(tree.rows(false))).toEqual(["a", "c"]);
    await tree.toggle("/a");
    expect(paths(tree.rows(false))[1]).toBe("  src"); // children kept, collapsed
  });

  it("a listing error shows on the folder; refresh lists expanded folders again", async () => {
    const { d, tree } = fixture();
    await tree.expand("/a");
    await tree.expand("/a/src");
    await tree.expand("/a/src/deep");
    tree.select("/a/src/deep/x.ts");
    // On disk: deep is gone, a new file appears in src.
    delete d.tree["/a/src/deep"];
    d.tree["/a/src"] = [file("/a/src/main.ts"), file("/a/src/new.ts")];
    d.listed.length = 0;
    await tree.refresh();
    expect(d.listed).toEqual(["/a", "/a/src"]);
    expect(paths(tree.rows(false)).slice(0, 4)).toEqual([
      "a",
      "  src",
      "    main.ts",
      "    new.ts",
    ]);
    expect(tree.state().selected).toBeNull();
    expect(tree.state().nodes.has("/a/src/deep")).toBe(false);
    // Refresh of one folder only.
    d.listed.length = 0;
    await tree.refresh("/a/src");
    expect(d.listed).toEqual(["/a/src"]);
    // A folder that cannot be listed.
    await tree.expand("/b");
    delete d.tree["/b"];
    await tree.refresh("/b");
    const b = tree.rows(false).find((r) => r.path === "/b")!;
    expect(b.error).toBe("NotFound: gone (/b)");
    expect(b.loading).toBe(false);
  });

  it("reveals a listed file: selects it and expands its ancestors, without listing", async () => {
    const { d, tree } = fixture();
    expect(tree.reveal("/a/src/main.ts")).toBe(false); // not listed yet
    await tree.expand("/a");
    await tree.expand("/a/src");
    tree.collapseAll();
    d.listed.length = 0;
    expect(tree.reveal("/a/src/main.ts")).toBe(true);
    expect(d.listed).toEqual([]);
    expect(tree.state().selected).toBe("/a/src/main.ts");
    expect(paths(tree.rows(false))).toContain("    main.ts");
    expect(tree.reveal("/elsewhere/x")).toBe(false);
  });

  it("isInside works with both separators and not on name prefixes", () => {
    expect(isInside("/a/b", "/a")).toBe(true);
    expect(isInside("/a", "/a")).toBe(true);
    expect(isInside("/ab", "/a")).toBe(false);
    expect(isInside("C:\\p\\x", "C:\\p")).toBe(true);
  });
});

describe("tree keyboard", () => {
  async function rows() {
    const { tree } = fixture();
    await tree.expand("/a");
    return { tree, rows: tree.rows(false) };
  }

  it("moves with Up, Down, Home and End", async () => {
    const { rows: r } = await rows();
    expect(treeKey(r, null, "ArrowDown")).toEqual({ select: "/a", action: null });
    expect(treeKey(r, "/a", "ArrowDown")!.select).toBe("/a/src");
    expect(treeKey(r, "/a", "ArrowUp")!.select).toBe("/a");
    expect(treeKey(r, "/a/src", "End")!.select).toBe("/gone");
    expect(treeKey(r, "/gone", "ArrowDown")!.select).toBe("/gone");
    expect(treeKey(r, "/gone", "Home")!.select).toBe("/a");
    expect(treeKey([], null, "ArrowDown")).toBeNull();
  });

  it("Right expands or enters, Left collapses or goes to the parent", async () => {
    const { rows: r } = await rows();
    expect(treeKey(r, "/a/src", "ArrowRight")).toEqual({
      select: "/a/src",
      action: null,
      expand: "/a/src",
    });
    expect(treeKey(r, "/a", "ArrowRight")!.select).toBe("/a/src");
    expect(treeKey(r, "/a/readme.md", "ArrowRight")).toBeNull();
    expect(treeKey(r, "/a", "ArrowLeft")).toEqual({ select: "/a", action: null, collapse: "/a" });
    expect(treeKey(r, "/a/readme.md", "ArrowLeft")!.select).toBe("/a");
    expect(treeKey(r, "/b", "ArrowLeft")).toBeNull();
    expect(treeKey(r, null, "ArrowRight")!.select).toBe("/a");
  });

  it("Enter opens and Space previews files; both toggle folders; unreachable files do nothing", async () => {
    const { rows: r } = await rows();
    expect(treeKey(r, "/a/readme.md", "Enter")).toEqual({ select: "/a/readme.md", action: "open" });
    expect(treeKey(r, "/a/readme.md", " ")).toEqual({ select: "/a/readme.md", action: "preview" });
    expect(treeKey(r, "/a/to-file", "Enter")!.action).toBe("open");
    expect(treeKey(r, "/a/src", "Enter")!.action).toBe("toggle");
    expect(treeKey(r, "/a/src", " ")!.action).toBe("toggle");
    expect(treeKey(r, "/a/out", "Enter")).toBeNull();
    expect(treeKey(r, "/a/readme.md", "x")).toBeNull();
  });

  it("type-ahead finds the next name, cycles on one repeated letter, wraps", async () => {
    const { rows: r } = await rows();
    // a, src, link-dir, readme.md, out, to-file, Bee, gone
    expect(typeAhead(r, null, "r")).toBe("/a/readme.md");
    expect(typeAhead(r, "/a", "RE")).toBe("/a/readme.md");
    expect(typeAhead(r, "/a/readme.md", "re")).toBe("/a/readme.md"); // still matches
    expect(typeAhead(r, "/a/src", "b")).toBe("/b");
    expect(typeAhead(r, "/b", "a")).toBe("/a"); // wraps
    expect(typeAhead(r, "/a/to-file", "tt")).toBe("/a/to-file"); // only one t row
    expect(typeAhead(r, "/a", "zz")).toBeNull();
    expect(typeAhead(r, "/a", "")).toBeNull();
  });
});

describe("baseName", () => {
  it("is the last segment, with either separator and trailing ones ignored", () => {
    expect(baseName("/home/u/work.semola-workspace")).toBe("work.semola-workspace");
    expect(baseName("C:\\Users\\u\\proj\\")).toBe("proj");
    expect(baseName("/")).toBe("/");
    expect(baseName("name")).toBe("name");
  });
});
