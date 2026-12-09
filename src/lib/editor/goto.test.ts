import { describe, expect, it } from "vitest";
import { Text } from "@codemirror/state";
import { gotoOffset, gotoPrompt, parseGotoLine } from "./goto";
import { setCurrentLocale } from "../i18n/state.svelte";

describe("Go to Line/Column input", () => {
  it.each([
    ["42", { line: 42 }],
    [" 42 ", { line: 42 }],
    ["42:7", { line: 42, col: 7 }],
    ["42,7", { line: 42, col: 7 }],
    ["42 : 7", { line: 42, col: 7 }],
    ["", null],
    ["0", null],
    ["42:0", null],
    ["-3", null],
    ["4a", null],
    ["42:", null],
    [":7", null],
    ["1.5", null],
    ["99999999999999999999", null],
  ])("%j", (input, expected) => {
    expect(parseGotoLine(input)).toEqual(expected);
  });
});

describe("Go to Line/Column target", () => {
  const doc = Text.of(["first", "\tsecond", "", "last"]);

  it("goes to a line's start, or to a visual column (tabs count as the tab size)", () => {
    expect(gotoOffset(doc, { line: 2 }, 4)).toBe(doc.line(2).from);
    expect(gotoOffset(doc, { line: 1, col: 3 }, 4)).toBe(2);
    // Column 5 is just after the tab.
    expect(gotoOffset(doc, { line: 2, col: 5 }, 4)).toBe(doc.line(2).from + 1);
  });

  it("clamps to the last line and to the line's end", () => {
    expect(gotoOffset(doc, { line: 99 }, 4)).toBe(doc.line(4).from);
    expect(gotoOffset(doc, { line: 1, col: 99 }, 4)).toBe(doc.line(1).to);
    expect(gotoOffset(doc, { line: 3, col: 5 }, 4)).toBe(doc.line(3).from);
  });

  it("the prompt names the current line and the count, in both languages", () => {
    expect(gotoPrompt(3, 120)).toContain("Current line: 3 of 120.");
    setCurrentLocale("it");
    expect(gotoPrompt(3, 120)).toContain("Riga attuale: 3 di 120.");
    setCurrentLocale("en");
  });
});
