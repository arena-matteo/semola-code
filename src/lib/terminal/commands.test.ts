import { describe, expect, it, vi } from "vitest";
import { terminalCommands, type TerminalContext, type TerminalViewApi } from "./commands";

function setup(shown: boolean, focused: boolean, mounted = true) {
  const view: TerminalViewApi = {
    focus: vi.fn(),
    clear: vi.fn(),
    kill: vi.fn(async () => undefined),
    hasFocus: () => focused,
    openFind: vi.fn(),
  };
  const ctx: TerminalContext = {
    terminalShown: () => shown,
    showTerminal: vi.fn(),
    hidePanel: vi.fn(),
    terminal: () => (mounted ? view : null),
  };
  return { view, ctx, handlers: terminalCommands(ctx) };
}

const TOGGLE = "workbench.action.terminal.toggleTerminal";

describe("terminal commands", () => {
  it("Toggle Terminal shows and focuses it, or hides the panel when the terminal has the keyboard", () => {
    let t = setup(false, false);
    t.handlers[TOGGLE].run("keyboard");
    expect(t.ctx.showTerminal).toHaveBeenCalled();
    t = setup(true, false);
    t.handlers[TOGGLE].run("keyboard");
    expect(t.ctx.showTerminal).toHaveBeenCalled();
    t = setup(true, true);
    t.handlers[TOGGLE].run("keyboard");
    expect(t.ctx.hidePanel).toHaveBeenCalled();
    expect(t.ctx.showTerminal).not.toHaveBeenCalled();
  });

  it("Clear and Kill act on the view, and only once a terminal exists", () => {
    const t = setup(true, true);
    t.handlers["workbench.action.terminal.clear"].run("keyboard");
    t.handlers["workbench.action.terminal.kill"].run("keyboard");
    expect(t.view.clear).toHaveBeenCalled();
    expect(t.view.kill).toHaveBeenCalled();
    const none = setup(false, false, false);
    expect(none.handlers["workbench.action.terminal.clear"].when?.()).toBe(false);
    expect(none.handlers["workbench.action.terminal.kill"].when?.()).toBe(false);
  });

  it("Find shows the terminal and opens its find bar", () => {
    const t = setup(false, false);
    t.handlers["workbench.action.terminal.focusFind"].run("keyboard");
    expect(t.ctx.showTerminal).toHaveBeenCalled();
    expect(t.view.openFind).toHaveBeenCalled();
  });
});
