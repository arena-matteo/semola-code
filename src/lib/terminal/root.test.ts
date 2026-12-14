import { describe, expect, it } from "vitest";
import { activeRoot } from "./root";

describe("the terminal's working folder", () => {
  const folders = [{ path: "/w/app" }, { path: "/w/lib" }, { path: "/w/app/sub" }];

  it("is the folder holding the active document, the innermost one", () => {
    expect(activeRoot(folders, "/w/lib/src/a.ts")).toBe("/w/lib");
    expect(activeRoot(folders, "/w/app/sub/x.txt")).toBe("/w/app/sub");
    expect(activeRoot(folders, "/w/app/readme.md")).toBe("/w/app");
  });

  it("is the first folder when the document is elsewhere or none is open", () => {
    expect(activeRoot(folders, "/tmp/other.txt")).toBe("/w/app");
    expect(activeRoot(folders, "/w/application/a.txt")).toBe("/w/app");
    expect(activeRoot(folders, null)).toBe("/w/app");
  });

  it("skips missing folders and is none without folders", () => {
    expect(activeRoot([{ path: "/gone", exists: false }, { path: "/w" }], null)).toBe("/w");
    expect(activeRoot([], "/a/b")).toBeUndefined();
  });

  it("matches Windows paths without case and with either separator", () => {
    expect(activeRoot([{ path: "C:\\Work\\App" }], "c:/work/app/x.txt")).toBe("C:\\Work\\App");
  });
});
