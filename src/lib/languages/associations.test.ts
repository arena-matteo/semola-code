import { describe, expect, it } from "vitest";
import {
  createAssociations,
  extensionPattern,
  lookupAssociation,
  matchingPattern,
  toAssociations,
} from "./associations";

const known = (id: string) => ["json", "typescript", "markdown", "text"].includes(id);

describe("files.associations", () => {
  it("prefers the file's own entry over its extension", () => {
    const a = { "/w/notes.txt": "markdown", "*.txt": "json" };
    expect(lookupAssociation("/w/notes.txt", a, known)).toBe("markdown");
    expect(lookupAssociation("/w/other.txt", a, known)).toBe("json");
    expect(lookupAssociation("C:\\w\\other.TXT", a, known)).toBe("json");
  });

  it("takes the longest matching pattern and skips unknown languages", () => {
    const a = { "*.ts": "typescript", "*.d.ts": "json", "*.md": "nope" };
    expect(lookupAssociation("/w/a.d.ts", a, known)).toBe("json");
    expect(matchingPattern("/w/a.d.ts", a, known)).toBe("*.d.ts");
    expect(lookupAssociation("/w/a.ts", a, known)).toBe("typescript");
    expect(lookupAssociation("/w/a.md", a, known)).toBeNull();
    expect(lookupAssociation("/w/a.md", { "/w/a.md": "nope", "*.md": "markdown" }, known)).toBe(
      "markdown",
    );
  });

  it("does not match a bare pattern name, other extensions or an untitled document", () => {
    const a = { "*.txt": "json", "*.": "json", "*": "json" };
    expect(lookupAssociation("/w/.txt", a, known)).toBeNull();
    expect(lookupAssociation("/w/a.txt2", a, known)).toBeNull();
    expect(lookupAssociation("", a, known)).toBeNull();
  });

  it("reads only string entries of an object", () => {
    expect(toAssociations({ "*.a": "json", "*.b": 1, "": "json" })).toEqual({ "*.a": "json" });
    expect(toAssociations(["x"])).toEqual({});
    expect(toAssociations(null)).toEqual({});
  });

  it("gives the pattern of a file's extension", () => {
    expect(extensionPattern("/w/Notes.TXT")).toBe("*.txt");
    expect(extensionPattern("/w/a.d.ts")).toBe("*.ts");
    expect(extensionPattern("/w/.bashrc")).toBeNull();
    expect(extensionPattern("/w/Makefile")).toBeNull();
    expect(extensionPattern("")).toBeNull();
  });

  it("holds the current value", () => {
    const h = createAssociations(known);
    expect(h.lookup("/w/a.txt")).toBeNull();
    h.set({ "*.txt": "json" });
    expect(h.get()).toEqual({ "*.txt": "json" });
    expect(h.lookup("/w/a.txt")).toBe("json");
    h.set("broken");
    expect(h.lookup("/w/a.txt")).toBeNull();
  });
});
