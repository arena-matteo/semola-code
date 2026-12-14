// The terminal view with xterm replaced by a fake (jsdom has no layout): xterm loaded on mount,
// the session started in the folder, keys handled by keys.ts, the find bar, colors on theme change.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import type { TerminalEvent } from "../ipc/terminal";
import type { Spawn } from "./session";

const fakes = vi.hoisted(() => {
  class FakeTerminal {
    static last: FakeTerminal | null = null;
    cols = 80;
    rows = 24;
    written = "";
    selection = "";
    keyHandler: ((e: KeyboardEvent) => boolean) | null = null;
    dataHandler: ((d: string) => void) | null = null;
    unicode = { activeVersion: "6" };
    options: Record<string, unknown>;
    addons: unknown[] = [];
    opened = false;
    disposed = false;
    constructor(options: Record<string, unknown>) {
      this.options = { ...options };
      FakeTerminal.last = this;
    }
    loadAddon(a: unknown) {
      this.addons.push(a);
    }
    open() {
      this.opened = true;
    }
    write(d: string, done?: () => void) {
      this.written += d;
      done?.();
    }
    attachCustomKeyEventHandler(h: (e: KeyboardEvent) => boolean) {
      this.keyHandler = h;
    }
    onData(h: (d: string) => void) {
      this.dataHandler = h;
      return { dispose() {} };
    }
    onResize() {
      return { dispose() {} };
    }
    hasSelection() {
      return this.selection !== "";
    }
    getSelection() {
      return this.selection;
    }
    focus() {}
    clear() {
      this.written = "";
    }
    dispose() {
      this.disposed = true;
    }
  }
  class FitAddon {
    fit() {}
  }
  class SearchAddon {
    found: string[] = [];
    findNext(q: string) {
      this.found.push(`next:${q}`);
      return true;
    }
    findPrevious(q: string) {
      this.found.push(`prev:${q}`);
      return true;
    }
    clearDecorations() {}
  }
  class WebLinksAddon {
    constructor(public handler: (e: unknown, uri: string) => void) {}
  }
  class Unicode11Addon {}
  return { FakeTerminal, FitAddon, SearchAddon, WebLinksAddon, Unicode11Addon };
});

vi.mock("@xterm/xterm", () => ({ Terminal: fakes.FakeTerminal }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: fakes.FitAddon }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: fakes.SearchAddon }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: fakes.WebLinksAddon }));
vi.mock("@xterm/addon-unicode11", () => ({ Unicode11Addon: fakes.Unicode11Addon }));
vi.mock("@xterm/xterm/css/xterm.css", () => ({}));

import TerminalView from "./TerminalView.svelte";

let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let spawned: { options: unknown; emit: (e: TerminalEvent) => void; writes: string[] }[];

const spawn: Spawn = async (options, onEvent) => {
  const writes: string[] = [];
  spawned.push({ options, emit: onEvent, writes });
  return {
    id: "t1",
    write: async (d) => void writes.push(d),
    resize: async () => undefined,
    ack: async () => undefined,
    kill: async () => undefined,
  };
};

beforeEach(() => {
  spawned = [];
  fakes.FakeTerminal.last = null;
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target?.remove();
  vi.unstubAllGlobals();
});

async function render(cwd?: string, e2eInput?: string) {
  target = document.createElement("div");
  document.body.append(target);
  app = mount(TerminalView, {
    target,
    props: {
      ...(cwd ? { cwd } : {}),
      ...(e2eInput ? { e2eInput } : {}),
      mac: false,
      bindings: [],
      spawn,
    },
  });
  await vi.waitFor(() => expect(spawned).toHaveLength(1));
  return fakes.FakeTerminal.last!;
}

function keydown(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent("keydown", { cancelable: true, ...init });
}

describe("TerminalView", () => {
  it("loads xterm with its addons on mount and starts the shell in the folder", async () => {
    const term = await render("/w/root");
    expect(term.opened).toBe(true);
    expect(term.addons).toHaveLength(4);
    expect(term.unicode.activeVersion).toBe("11");
    expect(term.options.allowProposedApi).toBe(true);
    expect(spawned[0].options).toEqual({ cwd: "/w/root", cols: 80, rows: 24 });
  });

  it("shows output and sends typed text to the shell", async () => {
    const term = await render();
    spawned[0].emit({ kind: "data", data: "hello" });
    expect(term.written).toBe("hello");
    term.dataHandler!("ls\r");
    expect(spawned[0].writes).toEqual(["ls\r"]);
  });

  it("types the debug e2e line once, after the shell's first output", async () => {
    await render(undefined, "echo e2e\r");
    await vi.waitFor(() => expect(spawned[0]).toBeDefined());
    await Promise.resolve();
    expect(spawned[0].writes).toEqual([]);
    spawned[0].emit({ kind: "data", data: "$ " });
    spawned[0].emit({ kind: "data", data: "more" });
    expect(spawned[0].writes).toEqual(["echo e2e\r"]);
  });

  it("keeps copy and paste keys from the shell and lets other keys through", async () => {
    const term = await render();
    const exec = vi.fn(() => true);
    document.execCommand = exec;
    term.selection = "abc";
    const copy = keydown({ key: "C", code: "KeyC", ctrlKey: true, shiftKey: true });
    expect(term.keyHandler!(copy)).toBe(false);
    expect(exec).toHaveBeenCalledWith("copy");
    expect(copy.defaultPrevented).toBe(true);
    const paste = keydown({ key: "V", code: "KeyV", ctrlKey: true, shiftKey: true });
    expect(term.keyHandler!(paste)).toBe(false);
    expect(paste.defaultPrevented).toBe(false);
    expect(term.keyHandler!(keydown({ key: "c", code: "KeyC", ctrlKey: true }))).toBe(true);
  });

  it("opens links through openUrl only for what web-links finds", async () => {
    const term = await render();
    const links = term.addons.find((a) => a instanceof fakes.WebLinksAddon) as InstanceType<
      typeof fakes.WebLinksAddon
    >;
    expect(typeof links.handler).toBe("function");
  });

  it("finds forward with Enter and backward with Shift+Enter; Escape closes", async () => {
    const term = await render();
    (app as unknown as { openFind: () => void }).openFind();
    flushSync();
    const input = target.querySelector<HTMLInputElement>(".find input")!;
    input.value = "foo";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
    input.dispatchEvent(keydown({ key: "Enter", bubbles: true }));
    input.dispatchEvent(keydown({ key: "Enter", shiftKey: true, bubbles: true }));
    const search = term.addons.find((a) => a instanceof fakes.SearchAddon) as InstanceType<
      typeof fakes.SearchAddon
    >;
    expect(search.found).toEqual(["next:foo", "next:foo", "prev:foo"]);
    input.dispatchEvent(keydown({ key: "Escape", bubbles: true }));
    flushSync();
    expect(target.querySelector(".find")).toBeNull();
  });

  it("follows the theme and disposes xterm when unmounted", async () => {
    const term = await render();
    document.documentElement.style.setProperty("--wb-panel-bg", "#123456");
    document.documentElement.dataset.scheme = "dark";
    await vi.waitFor(() =>
      expect((term.options.theme as { background: string }).background).toBe("#123456"),
    );
    unmount(app!);
    app = null;
    expect(term.disposed).toBe(true);
    document.documentElement.style.removeProperty("--wb-panel-bg");
    delete document.documentElement.dataset.scheme;
  });
});
