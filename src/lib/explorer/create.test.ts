import { describe, expect, it } from "vitest";
import { createExplorerCreation, describeCreateError, describeName } from "./create";
import { createExplorerTree } from "./tree";
import type { Created, Listing } from "../ipc/types";

describe("describeName", () => {
  it("is silent for an empty name, an error on Windows, a warning elsewhere", () => {
    expect(describeName("", "unix")).toEqual({ error: null, warnings: [] });
    expect(describeName("a:b", "windows")).toEqual({
      error: '“a:b” contains a character Windows does not allow (\\ < > : " | ? *).',
      warnings: [],
    });
    expect(describeName("a:b", "unix").warnings).toEqual([
      'Not usable on Windows: “a:b” contains a character Windows does not allow (\\ < > : " | ? *).',
    ]);
  });
});

describe("describeCreateError", () => {
  it("names an existing entry, a refused name, or shows the error as it is", () => {
    expect(describeCreateError({ code: "Exists", message: "x", path: "/w/a" }, "a")).toBe(
      "“a” already exists here: choose another name.",
    );
    expect(
      describeCreateError({ code: "InvalidName", message: "reserved", path: "nul" }, "nul"),
    ).toBe("“nul” is a name reserved by Windows.");
    expect(
      describeCreateError({ code: "OutOfScope", message: "not inside", path: "/x" }, "f"),
    ).toBe("OutOfScope: not inside (/x)");
  });
});

describe("createExplorerCreation", () => {
  const listing = (path: string): Listing => ({
    path,
    entries:
      path === "/w"
        ? [
            { name: "d", path: "/w/d", kind: "dir", target: null, hidden: false },
            { name: "f.txt", path: "/w/f.txt", kind: "file", target: null, hidden: false },
          ]
        : [],
    skipped: 0,
  });

  it("starts in the selected folder, a file's folder or the only root, and stays on Rust's refusal", async () => {
    const tree = createExplorerTree((p) => Promise.resolve(listing(p)));
    tree.setRoots([{ path: "/w", name: null, exists: true }], () => "w");
    const asked: [string, string, string][] = [];
    let refuse = true;
    const creation = createExplorerCreation(tree, (parent, name, kind) => {
      asked.push([parent, name, kind]);
      if (refuse)
        return Promise.reject({ code: "Exists", message: "x", path: `${parent}/${name}` });
      return Promise.resolve<Created>({ path: `${parent}/${name}`, folders: [], warnings: [] });
    });
    const drafts: unknown[] = [];
    creation.subscribe((d) => drafts.push(d));
    await expect(creation.start("file")).resolves.toBe(true);
    expect(drafts.at(-1)).toEqual({ parent: "/w", kind: "file" });
    tree.select("/w/f.txt");
    await creation.start("folder");
    expect(drafts.at(-1)).toEqual({ parent: "/w", kind: "folder" });
    await creation.start("file", "/w/d");
    expect(drafts.at(-1)).toEqual({ parent: "/w/d", kind: "file" });
    expect(tree.state().nodes.get("/w/d")!.expanded).toBe(true);
    // A name refused while typing never reaches Rust.
    await expect(creation.submit("..")).resolves.toEqual({
      error: "“..” cannot be used as a name.",
    });
    await expect(creation.submit("g")).resolves.toEqual({
      error: "“g” already exists here: choose another name.",
    });
    expect(drafts.at(-1)).toEqual({ parent: "/w/d", kind: "file" });
    refuse = false;
    await expect(creation.submit("g")).resolves.toEqual({
      created: { path: "/w/d/g", folders: [], warnings: [] },
    });
    expect(drafts.at(-1)).toBeNull();
    expect(asked).toEqual([
      ["/w/d", "g", "file"],
      ["/w/d", "g", "file"],
    ]);
    // Several roots and no selection: nowhere to create.
    tree.setRoots(
      [
        { path: "/w", name: null, exists: true },
        { path: "/v", name: null, exists: true },
      ],
      (f) => f.path,
    );
    tree.select(null);
    await expect(creation.start("file")).resolves.toBe(false);
  });
});
