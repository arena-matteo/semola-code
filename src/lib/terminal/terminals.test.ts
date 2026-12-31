import { describe, expect, it, vi } from "vitest";
import { terminalTabCommands } from "./commands";
import { bindingsFor } from "../commands/keymap";
import { APP_COMMANDS_IN_TERMINAL, keyAction } from "./keys";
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

describe("names and moving between terminals (CR-001, THINK r3 6 and 7)", () => {
  it("names one, at most 40 characters; an empty name gives back the number", () => {
    const t = createTerminals();
    const [a, b] = [t.open("/1"), t.open("/2")];
    t.rename(a, "  server  ");
    expect(t.state().list.map((e) => e.name)).toEqual(["server", undefined]);
    t.rename(b, "x".repeat(60));
    expect(t.state().list[1]!.name).toBe("x".repeat(40));
    t.rename(a, "   ");
    expect(t.state().list[0]!.name).toBeUndefined();
    const before = t.state();
    t.rename(a, "");
    t.rename(99, "none");
    expect(t.state()).toBe(before);
    // A new terminal has no name, and takes no number from a named one.
    t.open("/3");
    expect(t.state().list[2]).toMatchObject({ number: 3 });
  });

  it("steps to the next and previous one, wrapping around", () => {
    const t = createTerminals();
    t.step(1);
    const a = t.open("/1");
    t.step(1);
    expect(t.state().active).toBe(a);
    const [b, c] = [t.open("/2"), t.open("/3")];
    t.step(1);
    expect(t.state().active).toBe(a);
    t.step(-1);
    expect(t.state().active).toBe(c);
    t.step(-1);
    expect(t.state().active).toBe(b);
  });

  it("uses the file tabs' keys inside the terminal, held down too", () => {
    const key = (k: string, code: string, more: Partial<KeyboardEvent> = {}) => ({
      key: k,
      code,
      ctrlKey: false,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      repeat: false,
      defaultPrevented: false,
      ...more,
    });
    const linux = { mac: false, hasSelection: false, bindings: bindingsFor(false) };
    const mac = { mac: true, hasSelection: false, bindings: bindingsFor(true) };
    const down = key("PageDown", "PageDown", { ctrlKey: true });
    expect(keyAction(down, linux)).toBe("next");
    expect(keyAction({ ...down, repeat: true }, linux)).toBe("none");
    expect(keyAction(key("PageUp", "PageUp", { ctrlKey: true }), linux)).toBe("previous");
    expect(keyAction(key("Tab", "Tab", { ctrlKey: true }), linux)).toBe("next");
    expect(keyAction(key("Tab", "Tab", { ctrlKey: true, shiftKey: true }), mac)).toBe("previous");
    const right = key("ArrowRight", "ArrowRight", { metaKey: true, altKey: true });
    expect(keyAction(right, mac)).toBe("next");
    // Without Ctrl they are the shell's, held down or not.
    expect(keyAction(key("PageDown", "PageDown"), linux)).toBe("shell");
    expect(keyAction(key("Tab", "Tab", { repeat: true }), linux)).toBe("shell");
  });
});

describe("the terminal tabs' commands", () => {
  it("New Terminal is always there, Close Terminal Tab once one is open", () => {
    let any = false;
    const ctx = {
      any: () => any,
      openNew: vi.fn(),
      closeActive: vi.fn(),
      renameActive: vi.fn(),
      step: vi.fn(),
    };
    const commands = terminalTabCommands(ctx);
    commands["workbench.action.terminal.new"].run("keyboard");
    expect(ctx.openNew).toHaveBeenCalledWith("keyboard");
    const close = commands["workbench.action.terminal.closeTab"];
    expect(close.when!()).toBe(false);
    any = true;
    expect(close.when!()).toBe(true);
    close.run("palette");
    expect(ctx.closeActive).toHaveBeenCalled();
    commands["workbench.action.terminal.rename"].run("palette");
    expect(ctx.renameActive).toHaveBeenCalled();
    commands["workbench.action.terminal.focusNext"].run("palette");
    commands["workbench.action.terminal.focusPrevious"].run("palette");
    expect(ctx.step.mock.calls).toEqual([[1], [-1]]);
  });

  it("New Terminal's key works from inside the terminal", () => {
    expect(APP_COMMANDS_IN_TERMINAL).toContain("workbench.action.terminal.new");
  });

  it("brings back the tabs of the last time; one waits until it is shown", () => {
    const terminals = createTerminals();
    const waiting = () => terminals.state().list.map((entry) => entry.waiting === true);
    terminals.restore([], 0);
    expect(terminals.state()).toEqual({ list: [], active: null });
    terminals.restore(
      [
        { number: 3, name: "server", cwd: "/a" },
        { number: 1, cwd: undefined },
        { number: 2, cwd: "/b" },
        { number: 5, cwd: "/c" },
      ],
      1,
    );
    const keys = terminals.state().list.map((entry) => entry.key);
    expect(terminals.state().active).toBe(keys[1]);
    expect(waiting()).toEqual([true, false, true, true]);
    terminals.activate(keys[0]!);
    expect(waiting()).toEqual([false, false, true, true]);
    terminals.step(-1);
    expect(terminals.state().active).toBe(keys[3]);
    expect(waiting()).toEqual([false, false, true, false]);
    // The neighbor of a closed one is shown.
    terminals.close(keys[3]!);
    expect(terminals.state().active).toBe(keys[2]);
    expect(waiting()).toEqual([false, false, false]);
    // The numbers go on from the ones in use; nothing is brought back over open terminals.
    terminals.open(undefined);
    expect(terminals.state().list.at(-1)!.number).toBe(4);
    terminals.restore([{ number: 9, cwd: undefined }], 0);
    expect(terminals.state().list).toHaveLength(4);
  });

  it("a wrong place of the active one is the first", () => {
    const terminals = createTerminals();
    terminals.restore([{ number: 7, cwd: undefined }], 4);
    expect(terminals.state().active).toBe(terminals.state().list[0]!.key);
  });
});
