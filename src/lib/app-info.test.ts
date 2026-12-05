import { describe, expect, it } from "vitest";
import { APP_TITLE, formatWindowTitle } from "./app-info";

describe("formatWindowTitle", () => {
  it("shows only the product name without a file", () => {
    expect(formatWindowTitle()).toBe(APP_TITLE);
    expect(formatWindowTitle("   ")).toBe(APP_TITLE);
  });

  it("puts the file name before the product name", () => {
    expect(formatWindowTitle("notes.md")).toBe("notes.md — Semola Code");
  });

  it("marks unsaved changes", () => {
    expect(formatWindowTitle("notes.md", true)).toBe("● notes.md — Semola Code");
  });

  it("runs in a DOM environment", () => {
    document.title = formatWindowTitle("a.txt");
    expect(document.title).toBe("a.txt — Semola Code");
  });
});
