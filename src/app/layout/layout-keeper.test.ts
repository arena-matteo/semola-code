// The layout of each workspace (m1-layout-persistence): what is remembered, for whom, and when.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceKey } from "../../lib/ipc/workspace";
import { createWorkspaceStore, type WorkspaceIpc } from "../../lib/workspace/workspace";
import type { WorkspaceFile } from "../../lib/ipc/types";
import { createLayoutKeeper, readLayout, SAVE_DELAY } from "./keeper";
import { createLayoutActions } from "./actions";
import { DEFAULT_LAYOUT } from "./model";
import { createLayoutStore } from "./store";

const name = (key: WorkspaceKey) => key.file ?? ([...key.folders].sort().join("+") || "none");

/** The disk: it outlives the windows opened on it. */
function disk() {
  const files = new Map<string, Record<string, unknown>>();
  const writes: string[] = [];
  let gate: Promise<void> | null = null;
  return {
    files,
    writes,
    /** Reads wait until the returned function is called. */
    hold(): () => void {
      let release = () => {};
      gate = new Promise((resolve) => (release = resolve));
      return () => {
        gate = null;
        release();
      };
    },
    read: async (key: WorkspaceKey) => {
      const waiting = gate;
      if (waiting) await waiting;
      return structuredClone(files.get(name(key)) ?? {});
    },
    write: async (key: WorkspaceKey, section: string, json: Record<string, unknown>) => {
      writes.push(name(key));
      files.set(name(key), { ...files.get(name(key)), [section]: json });
    },
  };
}
type Disk = ReturnType<typeof disk>;

const file = (path: string, folders: string[]): WorkspaceFile => ({
  path,
  folders: folders.map((folder) => ({ path: folder, name: null, exists: true })),
  settings: null,
  raw: {},
});

/** A window: its stores, and the folder that the next dialog picks. */
function open(on: Disk, folders: string[] = []) {
  let picked = "";
  const ipc = {
    pickFolder: async () => picked,
    openFolder: async () => picked,
    pickWorkspaceFile: async () => picked,
    openWorkspace: async (path: string) => file(path, ["/in-file"]),
    saveWorkspace: async () => undefined,
    removeRoot: async () => true,
    closeWorkspace: async () => undefined,
  } as unknown as WorkspaceIpc;
  const workspace = createWorkspaceStore({ ipc });
  workspace.applyStartup({ workspace: null, error: null, folders });
  const store = createLayoutStore();
  const events: unknown[] = [];
  const log = (event: string, fields?: unknown) => events.push([event, fields]);
  const keeper = createLayoutKeeper({ store, workspace, read: on.read, write: on.write, log });
  return {
    store,
    actions: createLayoutActions(store, log),
    workspace,
    keeper,
    events,
    pick: (path: string) => (picked = path),
  };
}

const settle = () => vi.advanceTimersByTimeAsync(SAVE_DELAY + 1);
const turn = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("the layout read from a file", () => {
  it("checks each value alone", () => {
    const good = { ...DEFAULT_LAYOUT, sidebarWidth: 300, activeView: "outline" };
    expect(readLayout(good)).toEqual(good);
    expect(readLayout({ ...good, sidebarWidth: "300", activeView: "x", panelVisible: 0 })).toEqual({
      ...DEFAULT_LAYOUT,
      activeView: "explorer",
    });
    expect(readLayout({ panelHeight: 1 })).toEqual({ ...DEFAULT_LAYOUT, panelHeight: 100 });
    expect(readLayout({ sidebarWidth: 9999 })).toEqual({ ...DEFAULT_LAYOUT, sidebarWidth: 600 });
    for (const nothing of [undefined, null, 3, "x", [], {}, { sidebarWidth: null, other: 1 }]) {
      expect(readLayout(nothing)).toBeNull();
    }
  });
});

describe("the layout of a workspace", () => {
  it("comes back after a restart, also without a workspace", async () => {
    for (const folders of [[], ["/a"]]) {
      const on = disk();
      const first = open(on, folders);
      await first.keeper.start();
      first.store.resizeSidebar(333);
      first.store.resizePanel(180);
      first.store.selectView("outline");
      first.store.selectPanelTab("epoch");
      first.store.togglePanel();
      await settle();
      const left = first.store.current();
      const second = open(on, folders);
      await second.keeper.start();
      expect(second.store.current()).toEqual(left);
      expect(second.events).toEqual([["layout.restore", { outcome: "done" }]]);
      await settle();
      expect(on.writes).toHaveLength(1);
    }
  });

  it("is written once after a gesture, and not when nothing changed", async () => {
    const on = disk();
    const { store, keeper } = open(on);
    await keeper.start();
    await settle();
    expect(on.writes).toEqual([]);
    for (let width = 261; width < 300; width++) {
      store.resizeSidebar(width);
      await vi.advanceTimersByTimeAsync(10);
    }
    expect(on.writes).toEqual([]);
    await settle();
    expect(on.writes).toEqual(["none"]);
    store.togglePanel();
    store.togglePanel();
    await settle();
    expect(on.writes).toHaveLength(1);
  });

  it("follows the project: its own when it has one, else what is on the screen", async () => {
    const on = disk();
    const w = open(on, ["/a"]);
    await w.keeper.start();
    w.store.resizeSidebar(400);
    // No pause: the change belongs to /a, though the project closes at once.
    await w.workspace.close();
    await settle();
    expect(on.writes).toEqual(["/a", "none"]);
    expect(w.store.current().sidebarWidth).toBe(400);
    w.store.resizeSidebar(200);
    await settle();
    w.pick("/a");
    await w.workspace.addFolder();
    await turn();
    expect(w.store.current().sidebarWidth).toBe(400);
    await w.workspace.close();
    await turn();
    expect(w.store.current().sidebarWidth).toBe(200);
  });

  it("goes with a folder that is added and with Save As, over an older one", async () => {
    const on = disk();
    on.files.set("/a+/b", { layout: { ...DEFAULT_LAYOUT, sidebarWidth: 555 } });
    const w = open(on, ["/a"]);
    await w.keeper.start();
    w.store.resizeSidebar(310);
    w.pick("/b");
    await w.workspace.addFolder();
    await settle();
    expect(w.store.current().sidebarWidth).toBe(310);
    expect(on.files.get("/a+/b")!.layout).toMatchObject({ sidebarWidth: 310 });
    w.pick("/w.semola-workspace");
    await w.workspace.saveAs();
    await settle();
    expect(on.files.get("/w.semola-workspace")!.layout).toMatchObject({ sidebarWidth: 310 });
    // Another workspace file has its own.
    on.files.set("/x.semola-workspace", { layout: { panelVisible: false } });
    await w.workspace.openPath("/x.semola-workspace");
    await settle();
    expect(w.store.current()).toEqual({ ...DEFAULT_LAYOUT, panelVisible: false });
  });

  it("keeps what the user moves while it is read, and nothing else is lost", async () => {
    const on = disk();
    const stored = { ...DEFAULT_LAYOUT, sidebarWidth: 500, panelVisible: false };
    on.files.set("/a", { layout: { ...stored, activeView: "outline" } });
    const w = open(on, ["/a"]);
    const release = on.hold();
    // Before the reading starts, too: the window is there first.
    w.store.selectPanelTab("output");
    const started = w.keeper.start();
    // Longer than a save waits: what is stored is not known yet, so nothing is written.
    await settle();
    expect(on.writes).toEqual([]);
    release();
    await started;
    // The panel stays: the user has just picked its tab.
    const merged = {
      ...stored,
      activeView: "outline",
      panelVisible: true,
      activePanelTab: "output",
    };
    expect(w.store.current()).toEqual(merged);
    expect(w.events).toEqual([["layout.restore", { outcome: "merged" }]]);
    await settle();
    expect(on.files.get("/a")!.layout).toEqual(merged);
  });

  it("a change made just before the project is left is added to its layout", async () => {
    const on = disk();
    const stored = { ...DEFAULT_LAYOUT, sidebarWidth: 500, activeView: "search" };
    on.files.set("/a", { layout: stored });
    const w = open(on, ["/a"]);
    const release = on.hold();
    const started = w.keeper.start();
    w.store.togglePanel();
    await w.workspace.close();
    release();
    await started;
    await settle();
    expect(on.files.get("/a")!.layout).toEqual({ ...stored, panelVisible: false });
  });

  it("opening a workspace file with the same folders shows its layout, and keeps it", async () => {
    const on = disk();
    const stored = { ...DEFAULT_LAYOUT, sidebarWidth: 500, panelVisible: false };
    on.files.set("/w.semola-workspace", { layout: stored });
    const w = open(on, ["/in-file"]);
    await w.keeper.start();
    await w.workspace.openPath("/w.semola-workspace");
    await settle();
    expect(w.store.current()).toEqual(stored);
    expect(on.files.get("/w.semola-workspace")!.layout).toEqual(stored);
  });

  it("a project opened for the first time comes back as it was, though nothing moved in it", async () => {
    const on = disk();
    const w = open(on, ["/a"]);
    await w.keeper.start();
    w.store.togglePanel();
    w.store.resizeSidebar(450);
    await settle();
    w.pick("/b");
    await w.workspace.openFolder();
    await settle();
    const again = open(on, ["/b"]);
    await again.keeper.start();
    expect(again.store.current()).toMatchObject({ panelVisible: false, sidebarWidth: 450 });
  });

  it("a layout that cannot be read now is not written over, until the user moves something", async () => {
    const on = disk();
    const w = open(on, []);
    await w.keeper.start();
    on.files.set("/a", { layout: { ...DEFAULT_LAYOUT, sidebarWidth: 500 } });
    const { read } = on;
    on.read = () => Promise.reject({ code: "Io", message: "held" });
    const again = open(on, []);
    await again.keeper.start();
    again.pick("/a");
    await again.workspace.openFolder();
    await settle();
    expect(on.writes).toEqual([]);
    expect(again.events.at(-1)).toEqual(["layout.restore", { outcome: "failed" }]);
    on.read = read;
    again.store.resizeSidebar(300);
    await settle();
    expect(on.writes).toEqual(["/a"]);
  });

  it("removing the last folder shows the layout without a project, as closing does", async () => {
    const on = disk();
    const none = { ...DEFAULT_LAYOUT, sidebarWidth: 200, panelVisible: false };
    const own = { ...DEFAULT_LAYOUT, sidebarWidth: 500 };
    on.files.set("none", { layout: none });
    on.files.set("/a", { layout: own });
    const w = open(on, ["/a"]);
    await w.keeper.start();
    await w.workspace.removeFolder("/a");
    await settle();
    expect(w.store.current()).toEqual(none);
    expect(on.files.get("none")!.layout).toEqual(none);
    expect(on.files.get("/a")!.layout).toEqual(own);
  });

  it("the same folder opened again is the same project for the next change", async () => {
    const on = disk();
    on.files.set("/a+/b", { layout: { ...DEFAULT_LAYOUT, sidebarWidth: 555 } });
    const w = open(on, ["/a"]);
    await w.keeper.start();
    w.store.resizeSidebar(310);
    w.pick("/a");
    await w.workspace.openFolder();
    w.pick("/b");
    await w.workspace.addFolder();
    await settle();
    expect(w.store.current().sidebarWidth).toBe(310);
    expect(on.files.get("/a+/b")!.layout).toMatchObject({ sidebarWidth: 310 });
  });

  it("a folder added while the layout is read goes on with that layout", async () => {
    for (const leave of [false, true]) {
      const on = disk();
      const stored = { ...DEFAULT_LAYOUT, sidebarWidth: 500, panelVisible: false };
      on.files.set("/a", { layout: stored });
      on.files.set("/a+/b", { layout: { ...DEFAULT_LAYOUT, sidebarWidth: 555 } });
      const w = open(on, ["/a"]);
      const release = on.hold();
      const started = w.keeper.start();
      w.pick("/b");
      await w.workspace.addFolder();
      if (leave) await w.workspace.close();
      release();
      await started;
      await settle();
      if (!leave) expect(w.store.current()).toEqual(stored);
      expect(on.files.get("/a+/b")!.layout).toEqual(stored);
      expect(on.files.get("/a")!.layout).toEqual(stored);
    }
  });

  it("removing a folder goes on with the same layout", async () => {
    const on = disk();
    on.files.set("/a", { layout: { ...DEFAULT_LAYOUT, sidebarWidth: 555 } });
    const w = open(on, ["/a", "/b"]);
    await w.keeper.start();
    w.store.resizeSidebar(310);
    await w.workspace.removeFolder("/b");
    await settle();
    expect(w.store.current().sidebarWidth).toBe(310);
    expect(on.files.get("/a")!.layout).toMatchObject({ sidebarWidth: 310 });
  });

  it("ignores a reading that arrives after another project was opened", async () => {
    const on = disk();
    on.files.set("/a", { layout: { ...DEFAULT_LAYOUT, sidebarWidth: 500 } });
    const w = open(on, ["/a"]);
    const release = on.hold();
    const started = w.keeper.start();
    await w.workspace.close();
    release();
    await started;
    await settle();
    expect(w.store.current()).toEqual(DEFAULT_LAYOUT);
    expect(on.files.get("/a")!.layout).toMatchObject({ sidebarWidth: 500 });
  });

  it("is the default when the file cannot be read, and stays usable when it cannot be written", async () => {
    const store = createLayoutStore();
    const workspace = createWorkspaceStore();
    const fail = () => Promise.reject(new Error("no disk"));
    const log = () => undefined;
    const keeper = createLayoutKeeper({ store, workspace, read: fail, write: fail, log });
    await keeper.start();
    expect(store.current()).toEqual(DEFAULT_LAYOUT);
    store.togglePanel();
    await settle();
    store.resizeSidebar(300);
    await settle();
    expect(store.current()).toMatchObject({ panelVisible: false, sidebarWidth: 300 });
    keeper.dispose();
  });
});

describe("only what the user chose", () => {
  it("a small window does not change the size, and it comes back with the space", async () => {
    const on = disk();
    const w = open(on);
    await w.keeper.start();
    w.store.resizeSidebar(500);
    w.store.resizePanel(400);
    await settle();
    w.store.setContainer({ width: 600, height: 300 });
    expect(w.store.current()).toMatchObject({ sidebarWidth: 300, panelHeight: 150 });
    await settle();
    expect(on.writes).toHaveLength(1);
    w.store.setContainer({ width: 2000, height: 1000 });
    expect(w.store.current()).toMatchObject({ sidebarWidth: 500, panelHeight: 400 });
    // A restart in a small window.
    const small = open(on);
    small.store.setContainer({ width: 600, height: 300 });
    await small.keeper.start();
    expect(small.store.current()).toMatchObject({ sidebarWidth: 300, panelHeight: 150 });
    small.store.togglePanel();
    await settle();
    expect(on.files.get("none")!.layout).toMatchObject({ sidebarWidth: 500, panelHeight: 400 });
  });

  it("a side bar closed for Settings counts as open, one closed by the user does not", async () => {
    const on = disk();
    const w = open(on);
    await w.keeper.start();
    w.actions.toggle("sidebar", "tab");
    expect(w.store.current().sidebarVisible).toBe(false);
    expect(w.store.hiddenForTab()).toBe(true);
    await settle();
    expect(on.writes).toEqual([]);
    w.store.togglePanel();
    await settle();
    expect(on.files.get("none")!.layout).toMatchObject({ sidebarVisible: true });
    // Opened and closed again by the user.
    w.actions.toggle("sidebar", "keyboard");
    w.actions.toggle("sidebar", "keyboard");
    expect(w.store.hiddenForTab()).toBe(false);
    await settle();
    expect(on.files.get("none")!.layout).toMatchObject({ sidebarVisible: false });
  });

  it("a layout restored while Settings is shown leaves the side bar closed for it", () => {
    const { store, actions } = open(disk());
    actions.toggle("sidebar", "tab");
    store.restore({ ...DEFAULT_LAYOUT, sidebarWidth: 300 });
    expect(store.current().sidebarVisible).toBe(false);
    expect(store.chosen()).toEqual({ ...DEFAULT_LAYOUT, sidebarWidth: 300 });
    store.restore({ ...DEFAULT_LAYOUT, sidebarVisible: false });
    expect(store.hiddenForTab()).toBe(false);
  });
});
