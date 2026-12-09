import { describe, expect, it } from "vitest";
import { get } from "svelte/store";
import { createStatusBarItems } from "./items";

const ids = (list: { id: string }[]) => list.map((item) => item.id);

describe("status-bar items", () => {
  it("lists visible items per side by order, registration order on ties", () => {
    const bar = createStatusBarItems();
    bar.register({ id: "eol", side: "right", order: 30, text: "LF" });
    bar.register({ id: "pos", side: "right", order: 10, text: "Ln 1, Col 1" });
    bar.register({ id: "a", side: "left", order: 5, text: "A" });
    bar.register({ id: "enc", side: "right", order: 30, text: "UTF-8" });
    bar.register({ id: "hidden", side: "right", order: 1, text: "x", visible: false });
    const state = get(bar);
    expect(ids(state.right)).toEqual(["pos", "eol", "enc"]);
    expect(ids(state.left)).toEqual(["a"]);
  });

  it("updates and disposes through the handle; a second dispose or a late update is ignored", () => {
    const bar = createStatusBarItems();
    const eol = bar.register({ id: "eol", side: "right", order: 1, text: "LF" });
    eol.update({ text: "CRLF", tooltip: "End of line" });
    expect(get(bar).right[0]).toMatchObject({ id: "eol", text: "CRLF", tooltip: "End of line" });
    eol.update({ visible: false });
    expect(get(bar).right).toEqual([]);
    eol.update({ visible: true, side: "left" });
    expect(ids(get(bar).left)).toEqual(["eol"]);
    eol.dispose();
    eol.dispose();
    eol.update({ text: "CR" });
    expect(get(bar)).toEqual({ left: [], right: [] });
    expect(bar.get("eol")).toBeUndefined();
    // The id is free again.
    bar.register({ id: "eol", side: "right", order: 1, text: "LF" });
  });

  it("refuses a duplicate id", () => {
    const bar = createStatusBarItems();
    bar.register({ id: "x", side: "left", order: 0, text: "x" });
    expect(() => bar.register({ id: "x", side: "left", order: 0, text: "y" })).toThrow(
      /already registered/,
    );
  });

  it("a click runs the item's command with source statusBar; text items and hidden ones do nothing", () => {
    const bar = createStatusBarItems();
    const runs: [string, string][] = [];
    const run = (command: string, source: string) => runs.push([command, source]);
    bar.register({ id: "eol", side: "right", order: 1, text: "LF", command: "change.eol" });
    bar.register({ id: "lang", side: "right", order: 2, text: "Plain Text" });
    const hidden = bar.register({ id: "h", side: "right", order: 3, text: "h", command: "c" });
    hidden.update({ visible: false });
    expect(bar.click("eol", run)).toBe(true);
    expect(bar.click("lang", run)).toBe(false);
    expect(bar.click("h", run)).toBe(false);
    expect(bar.click("missing", run)).toBe(false);
    expect(runs).toEqual([["change.eol", "statusBar"]]);
  });
});
