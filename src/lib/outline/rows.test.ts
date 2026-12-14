import { describe, expect, it } from "vitest";
import { flatten, outlineKey, topLevel, typeAhead } from "./rows";
import type { OutlineNode } from "./nodes";

const node = (id: string, children: OutlineNode[] = []): OutlineNode => ({
  id,
  label: id.split("/").pop()!,
  kind: children.length ? "object" : "key",
  from: 0,
  to: 0,
  children,
});

const tree = [node("/a", [node("/a/x"), node("/a/y", [node("/a/y/z")])]), node("/b")];
const ids = (rows: ReturnType<typeof flatten>) => rows.map((r) => r.node.id);

describe("outline rows", () => {
  it("show children of expanded nodes only, or all when asked", () => {
    expect(ids(flatten(tree, new Set()))).toEqual(["/a", "/b"]);
    expect(ids(flatten(tree, new Set(["/a"])))).toEqual(["/a", "/a/x", "/a/y", "/b"]);
    expect(ids(flatten(tree, new Set(), true))).toEqual(["/a", "/a/x", "/a/y", "/a/y/z", "/b"]);
    const [a, x] = flatten(tree, new Set(["/a"]));
    expect([a!.expandable, a!.expanded, a!.depth, x!.depth, x!.index, x!.siblings]).toEqual([
      true,
      true,
      0,
      1,
      1,
      2,
    ]);
  });

  it("open with the top level's expandable nodes expanded", () => {
    expect(topLevel(tree)).toEqual(["/a"]);
  });

  it("move with the arrows, expand and collapse with Right and Left", () => {
    const rows = flatten(tree, new Set(["/a"]));
    expect(outlineKey(rows, null, "ArrowDown")).toEqual({ select: "/a" });
    expect(outlineKey(rows, "/a", "ArrowDown")).toEqual({ select: "/a/x" });
    expect(outlineKey(rows, "/a/x", "ArrowUp")).toEqual({ select: "/a" });
    expect(outlineKey(rows, "/a", "End")).toEqual({ select: "/b" });
    expect(outlineKey(rows, "/b", "Home")).toEqual({ select: "/a" });
    expect(outlineKey(rows, "/a/y", "ArrowRight")).toEqual({ select: "/a/y", expand: "/a/y" });
    expect(outlineKey(rows, "/a", "ArrowRight")).toEqual({ select: "/a/x" });
    expect(outlineKey(rows, "/a", "ArrowLeft")).toEqual({ select: "/a", collapse: "/a" });
    expect(outlineKey(rows, "/a/x", "ArrowLeft")).toEqual({ select: "/a" });
    expect(outlineKey(rows, "/b", "ArrowRight")).toBeNull();
    expect(outlineKey([], null, "ArrowDown")).toBeNull();
  });

  it("jump with Enter (focus to the editor) and Space (focus stays)", () => {
    const rows = flatten(tree, new Set());
    expect(outlineKey(rows, "/b", "Enter")).toEqual({ select: "/b", jump: { focus: true } });
    expect(outlineKey(rows, "/b", " ")).toEqual({ select: "/b", jump: { focus: false } });
    expect(outlineKey(rows, null, "Enter")).toBeNull();
  });

  it("find the next label starting with the typed text", () => {
    const rows = flatten(tree, new Set(["/a"]));
    expect(typeAhead(rows, null, "y")).toBe("/a/y");
    expect(typeAhead(rows, "/a", "B")).toBe("/b");
    expect(typeAhead(rows, "/b", "a")).toBe("/a");
    expect(typeAhead(rows, "/b", "q")).toBeNull();
  });
});
