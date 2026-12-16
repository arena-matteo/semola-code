import { describe, expect, it, vi } from "vitest";
import { terminalTabCommands } from "./commands";
import { APP_COMMANDS_IN_TERMINAL } from "./keys";
import { createTerminals } from "./terminals";

describe("the open terminals", () => {
  it("opens each after the others, active, with the lowest free number", () => {
    const t = createTerminals();
    expect(t.state()).toEqual({ list: [], active: null });
    const a = t.open("/w");
    const b = t.open(undefined);
    const c = t.open("/w");
    expect(t.state().list.map((e) => [e.number, e.cwd, e.ended])).toEqual([
      [1, "/w", false],
      [2, undefined, false],
      [3, "/w", false],
    ]);
    expect(t.state().active).toBe(c);
    t.close(b);
    const d = t.open(undefined);
    expect(t.state().list.map((e) => e.number)).toEqual([1, 3, 2]);
    expect(new Set([a, b, c, d]).size).toBe(4);
  });

  it("closing the active one selects its right neighbor, else the left one", () => {
    const t = createTerminals();
    const [a, b, c] = [t.open("/1"), t.open("/2"), t.open("/3")];
    t.activate(b);
    t.close(b);
    expect(t.state().active).toBe(c);
    t.close(c);
    expect(t.state().active).toBe(a);
    t.close(a);
    expect(t.state()).toEqual({ list: [], active: null });
  });

  it("closing another one keeps the active one; unknown keys change nothing", () => {
    const t = createTerminals();
    const [a, b] = [t.open("/1"), t.open("/2")];
    t.close(a);
    expect(t.state().active).toBe(b);
    const before = t.state();
    t.close(99);
    t.activate(99);
    t.setEnded(99, true);
    expect(t.state()).toBe(before);
  });

  it("remembers which shells have ended", () => {
    const t = createTerminals();
    const [a, b] = [t.open("/1"), t.open("/2")];
    t.setEnded(a, true);
    expect(t.state().list.map((e) => e.ended)).toEqual([true, false]);
    t.setEnded(a, false);
    expect(t.state().list.map((e) => e.ended)).toEqual([false, false]);
    expect(t.state().active).toBe(b);
  });
});

describe("the terminal tabs' commands", () => {
  it("New Terminal is always there, Close Terminal Tab once one is open", () => {
    let any = false;
    const ctx = { any: () => any, openNew: vi.fn(), closeActive: vi.fn() };
    const commands = terminalTabCommands(ctx);
    commands["workbench.action.terminal.new"].run("keyboard");
    expect(ctx.openNew).toHaveBeenCalledWith("keyboard");
    const close = commands["workbench.action.terminal.closeTab"];
    expect(close.when!()).toBe(false);
    any = true;
    expect(close.when!()).toBe(true);
    close.run("palette");
    expect(ctx.closeActive).toHaveBeenCalled();
  });

  it("New Terminal's key works from inside the terminal", () => {
    expect(APP_COMMANDS_IN_TERMINAL).toContain("workbench.action.terminal.new");
  });
});
