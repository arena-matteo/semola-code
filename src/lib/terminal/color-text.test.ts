// The setting terminal.colorText reaches every open terminal, and a terminal works without its
// colors (m1-terminal-panel CR-002, THINK r5 6). The painter itself: painter.test.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { Spawn } from "./session";

const painters = vi.hoisted(() => ({
  fail: false,
  made: [] as { enabled: boolean; disposed: boolean }[],
}));

vi.mock("./painter", () => ({
  createPainter: (_term: unknown, _colors: unknown, enabled: boolean) => {
    if (painters.fail) throw new Error("no colors today");
    const painter = { enabled, disposed: false };
    painters.made.push(painter);
    return {
      setEnabled: (on: boolean) => void (painter.enabled = on),
      setColors: () => undefined,
      dispose: () => void (painter.disposed = true),
    };
  },
}));
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    unicode = { activeVersion: "6" };
    options = {};
    loadAddon() {}
    open() {}
    write(_data: string, done?: () => void) {
      done?.();
    }
    attachCustomKeyEventHandler() {}
    onData() {}
    onResize() {}
    focus() {}
    dispose() {}
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    fit() {}
  },
}));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class {} }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@xterm/addon-unicode11", () => ({ Unicode11Addon: class {} }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

import TerminalView from "./TerminalView.svelte";
import { setColorText, terminalOptions } from "./options.svelte";

let target: HTMLElement;
let apps: Record<string, unknown>[];
let spawned: number;
const spawn: Spawn = async () => {
  spawned++;
  const nothing = async () => undefined;
  return { id: `t${spawned}`, write: nothing, resize: nothing, ack: nothing, kill: nothing };
};

async function open() {
  const before = spawned;
  apps.push(mount(TerminalView, { target, props: { mac: false, bindings: [], spawn } }));
  await vi.waitFor(() => expect(spawned).toBe(before + 1));
  flushSync();
}

beforeEach(() => {
  target = document.createElement("div");
  document.body.appendChild(target);
  apps = [];
  spawned = 0;
  painters.fail = false;
  painters.made.length = 0;
  setColorText(true);
});

afterEach(() => {
  apps.forEach((app) => unmount(app));
  target.remove();
  setColorText(true);
});

describe("terminal.colorText", () => {
  it("is on unless it is false", () => {
    for (const value of [undefined, null, true, "x"]) {
      setColorText(value);
      expect(terminalOptions.colorText).toBe(true);
    }
    setColorText(false);
    expect(terminalOptions.colorText).toBe(false);
  });

  it("changes every open terminal at once, and the next ones start with it", async () => {
    await open();
    await open();
    const enabled = () => painters.made.map((painter) => painter.enabled);
    expect(enabled()).toEqual([true, true]);
    setColorText(false);
    flushSync();
    expect(enabled()).toEqual([false, false]);
    await open();
    expect(enabled()).toEqual([false, false, false]);
    setColorText(true);
    flushSync();
    expect(enabled()).toEqual([true, true, true]);
    unmount(apps.shift()!);
    expect(painters.made.map((painter) => painter.disposed)).toEqual([true, false, false]);
  });

  it("a terminal opens all the same when the colors cannot start", async () => {
    painters.fail = true;
    await open();
    expect(spawned).toBe(1);
    expect(painters.made).toEqual([]);
  });
});
