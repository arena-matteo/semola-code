// The terminal in the workbench (m1-terminal-panel, THINK decision 3): started on the first show
// of the Terminal tab, kept mounted while the panel is hidden or shows Output, Ctrl+` bound.
import { afterEach, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import Workbench from "./Workbench.svelte";
import type { AppInfo } from "../lib/ipc/types";
import { createLayoutStore, type LayoutStore } from "./layout/store";
import { bindingsFor, commandForEvent } from "../lib/commands/keymap";

const info: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: "/opt/semola/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};

let app: Record<string, unknown> | null = null;
let target: HTMLElement;

function render(): LayoutStore {
  const store = createLayoutStore();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: { info, error: null, store, log: () => {}, mac: false },
  });
  flushSync();
  return store;
}

const q = (s: string) => target.querySelector<HTMLElement>(s);

/** The terminal starts after the first paint (two animation frames). */
async function painted(): Promise<void> {
  for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(() => r(null)));
  flushSync();
}

afterEach(() => {
  if (app) unmount(app);
  app = null;
  target.remove();
});

describe("terminal in the workbench", () => {
  it("is not started while the panel shows Output", async () => {
    const store = createLayoutStore();
    store.selectPanelTab("output");
    target = document.createElement("div");
    document.body.appendChild(target);
    app = mount(Workbench, {
      target,
      props: { info, error: null, store, log: () => {}, mac: false },
    });
    await painted();
    expect(q('section[aria-label="Panel"] .terminal')).toBeNull();
    store.selectPanelTab("terminal");
    flushSync();
    expect(q('section[aria-label="Panel"] .terminal [data-testid="terminal-host"]')).not.toBeNull();
  });

  it("waits for the first paint, then stays mounted, hidden, when the panel is hidden", async () => {
    const store = render();
    expect(q('[data-testid="terminal-host"]')).toBeNull();
    await painted();
    const host = q('[data-testid="terminal-host"]');
    expect(host).not.toBeNull();
    store.togglePanel();
    flushSync();
    expect(q('section[aria-label="Panel"]')!.classList.contains("hidden")).toBe(true);
    expect(q('[data-testid="terminal-host"]')).toBe(host);
    store.togglePanel();
    store.selectPanelTab("output");
    flushSync();
    expect(q('[data-testid="terminal-host"]')).toBe(host);
    expect(q('section[aria-label="Panel"] .terminal')!.classList.contains("hidden")).toBe(true);
  });

  it("binds Ctrl+` to Toggle Terminal on every system", () => {
    const e = { key: "`", code: "Backquote", ctrlKey: true, metaKey: false, altKey: false };
    const ev = { ...e, shiftKey: false, repeat: false, defaultPrevented: false };
    expect(commandForEvent(ev, bindingsFor(false))).toBe(
      "workbench.action.terminal.toggleTerminal",
    );
    expect(commandForEvent(ev, bindingsFor(true))).toBe("workbench.action.terminal.toggleTerminal");
  });
});
