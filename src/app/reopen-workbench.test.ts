// The last project at start, Open Folder… and Close Folder and Open Another… in the mounted
// workbench (m1-layout-persistence, AC3), with a back end that remembers as Rust does.
import { afterEach, describe, expect, it, vi } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";

/** A terminal without a screen: only that it opens, and where, matters here. */
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    cols = 80;
    rows = 24;
    unicode = { activeVersion: "6" };
    options = {};
    loadAddon() {}
    open() {}
    write() {}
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

import Workbench from "./Workbench.svelte";
import { openStartupWorkspace } from "./startup";
import { createLayoutKeeper, SAVE_DELAY } from "./layout/keeper";
import { createLayoutStore } from "./layout/store";
import { createExplorerTree } from "../lib/explorer/tree";
import { createWorkspaceStore, type WorkspaceStore } from "../lib/workspace/workspace";
import { getStartupWorkspace } from "../lib/ipc/workspace";
import type { AppInfo, StartupWorkspace } from "../lib/ipc/types";
import { setCurrentLocale } from "../lib/i18n/state.svelte";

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
let workspace: WorkspaceStore;
let calls: string[];
/** The folders the shells were started in. */
let shells: unknown[];
/** What stays between two launches. */
let last: string[] = [];
let gone: string[] = [];
let states: Record<string, Record<string, unknown>> = {};
/** What the folder dialog answers; null is Cancel. */
let picks: (string | null)[] = [];

const q = (selector: string) => target.querySelector<HTMLElement>(selector);
const paths = () => workspace.state().folders.map((folder) => folder.path);

function backend() {
  calls = [];
  shells = [];
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    const key = JSON.stringify([args.file, args.folders]);
    if (!cmd.startsWith("plugin:")) calls.push(cmd);
    switch (cmd) {
      case "get_startup_workspace": {
        const folders = last.filter((path) => !gone.includes(path));
        const missing = last.filter((path) => gone.includes(path));
        if (folders.length === 0 && missing.length > 0) {
          const error = { code: "NotFound", message: "gone", path: missing[0] };
          return { workspace: null, error, folders: [] };
        }
        return { workspace: null, error: null, folders, ...(missing.length ? { missing } : {}) };
      }
      case "pick_folder":
        return picks.shift() ?? null;
      case "open_folder": {
        const path = picks.shift() ?? null;
        if (path !== null) last = [path];
        return path;
      }
      case "close_workspace":
        last = [];
        return null;
      case "read_workspace_state":
        return states[key] ?? {};
      case "write_workspace_state":
        states[key] = { ...states[key], [args.section as string]: args.json };
        return null;
      case "list_dir":
        return { path: args.path, entries: [], skipped: 0 };
      case "set_watched":
        return { roots: 0, files: 0, ignored: 0, polled: 0 };
      case "get_log_info":
        return { folder: "/l", file: "/l/s.log", level: "info", captureContent: false };
      case "terminal_spawn":
        shells.push(args.cwd ?? null);
        return "t1";
      default:
        return null;
    }
  });
}

/** Starts the app in the order of App.svelte: the project, its layout, then the terminal. */
async function launch(get = getStartupWorkspace, limit?: number) {
  backend();
  const store = createLayoutStore();
  workspace = createWorkspaceStore();
  const log = () => undefined;
  const keeper = createLayoutKeeper({ store, workspace, log });
  const slow = () => workspace.showOpening();
  const startup = openStartupWorkspace(workspace, get, slow, limit).then(() => keeper.start());
  target = document.createElement("div");
  document.body.appendChild(target);
  const tree = createExplorerTree();
  const layoutShown = () => keeper.shown();
  const props = {
    info,
    error: null,
    store,
    workspace,
    tree,
    log,
    startup,
    layoutShown,
    mac: false,
  };
  app = mount(Workbench, { target, props });
  await startup;
  await settle();
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 30));
  flushSync();
}

async function quit() {
  await new Promise((resolve) => setTimeout(resolve, SAVE_DELAY + 30));
  if (app) await unmount(app);
  app = null;
  target.remove();
}

async function press(key: string) {
  const init = { key, code: `Key${key}`, ctrlKey: true, shiftKey: true, bubbles: true };
  window.dispatchEvent(new KeyboardEvent("keydown", { ...init, cancelable: true }));
  await settle();
}

afterEach(async () => {
  if (app) await quit();
  clearMocks();
  setCurrentLocale("en");
  [last, gone, picks, states] = [[], [], [], {}];
});

describe("the last project", () => {
  it("opens again, until it is closed", async () => {
    await launch();
    expect(q(".explorer .empty")).not.toBeNull();
    picks = ["/a"];
    q(".explorer .empty button")!.click();
    await settle();
    expect(paths()).toEqual(["/a"]);
    await quit();
    await launch();
    expect(paths()).toEqual(["/a"]);
    expect(q(".explorer .empty")).toBeNull();
    await workspace.close();
    await quit();
    await launch();
    expect(paths()).toEqual([]);
  });

  it("shows a missing folder dimmed, and says why when nothing is left", async () => {
    last = ["/a", "/b"];
    gone = ["/a"];
    await launch();
    expect(workspace.state().folders).toEqual([
      { path: "/b", name: null, exists: true },
      { path: "/a", name: null, exists: false },
    ]);
    await quit();
    gone = ["/a", "/b"];
    await launch();
    expect(paths()).toEqual([]);
    expect(q('.explorer [role="alert"]')!.textContent).toContain("/a");
    expect(q(".explorer .empty")).not.toBeNull();
  });

  it("a missing folder added again can be opened in the tree", async () => {
    last = ["/a", "/b"];
    gone = ["/b"];
    await launch();
    const row = () =>
      [...target.querySelectorAll<HTMLElement>('.explorer [role="treeitem"]')].at(-1)!;
    expect(row().getAttribute("aria-expanded")).toBeNull();
    picks = ["/b"];
    await workspace.addFolder();
    await settle();
    expect(row().getAttribute("aria-expanded")).toBe("false");
    row().click();
    await settle();
    expect(row().getAttribute("aria-expanded")).toBe("true");
  });

  it("starts the shell in its folder, and none when its panel was hidden", async () => {
    last = ["/a"];
    await launch();
    await vi.waitFor(() => expect(shells).toEqual(["/a"]));
    q('[data-toggle="panel"]')!.click();
    flushSync();
    await quit();
    await launch();
    expect(q("section:not(.hidden)")).toBeNull();
    // Time for a shell to start, if one did.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(shells).toEqual([]);
    q('[data-toggle="panel"]')!.click();
    await vi.waitFor(() => expect(shells).toEqual(["/a"]));
  });
});

describe("a drive that does not answer", () => {
  it("does not hold the start: the layout and the shell go on, the project comes later", async () => {
    let answer: (startup: StartupWorkspace) => void = () => {};
    const get = () => new Promise<StartupWorkspace>((resolve) => (answer = resolve));
    states['[null,["/a"]]'] = { layout: { sidebarWidth: 400 } };
    await launch(get, 50);
    await vi.waitFor(() => expect(shells).toHaveLength(1));
    expect(q(".explorer .empty p")!.textContent).toContain("Opening the last project");
    answer({ workspace: null, error: null, folders: ["/a"] });
    await settle();
    await settle();
    expect(paths()).toEqual(["/a"]);
    expect(q("aside")!.style.width).toBe("400px");
    await quit();
    // Nothing comes: the explorer no longer waits.
    await launch(get, 50);
    answer({ workspace: null, error: null, folders: [] });
    await settle();
    expect(q(".explorer .empty p")!.textContent).toBe("No folder open.");
  });
});

describe("the keys", () => {
  it("Ctrl+Shift+O replaces the project; Cancel leaves it", async () => {
    last = ["/a", "/b"];
    await launch();
    picks = [null, "/c"];
    await press("O");
    expect(paths()).toEqual(["/a", "/b"]);
    await press("O");
    expect(paths()).toEqual(["/c"]);
    expect(calls).not.toContain("close_workspace");
  });

  it("Ctrl+Shift+W closes it first; Cancel leaves nothing open, also at the next start", async () => {
    last = ["/a"];
    await launch();
    picks = ["/b", null];
    await press("W");
    expect(paths()).toEqual(["/b"]);
    await press("W");
    expect(paths()).toEqual([]);
    expect(calls.filter((cmd) => cmd === "close_workspace")).toHaveLength(2);
    // With nothing open it only asks.
    picks = [null];
    await press("W");
    expect(calls.filter((cmd) => cmd === "close_workspace")).toHaveLength(2);
    expect(calls.filter((cmd) => cmd === "open_folder")).toHaveLength(3);
    await quit();
    await launch();
    expect(paths()).toEqual([]);
  });

  it("the empty explorer offers Open Folder… first, in Italian too", async () => {
    await launch();
    expect(q(".explorer .empty button")!.textContent!.trim()).toBe("Open Folder… Ctrl+Shift+O");
    setCurrentLocale("it");
    flushSync();
    expect(q(".explorer .empty button")!.textContent!.trim()).toBe("Apri cartella… Ctrl+Shift+O");
  });

  it.each([
    ["the outline in view", { sidebarVisible: true, activeView: "outline" }],
    ["the side bar hidden", { sidebarVisible: false, activeView: "explorer" }],
  ])("Open Folder in Welcome shows the explorer, over a folder left with %s", async (_, layout) => {
    states = { [JSON.stringify([null, ["/w/app"]])]: { layout } };
    last = [];
    await launch();
    picks = ["/w/app"];
    q('#editor-panel-welcome [data-start="workbench.action.files.openFolder"]')!.click();
    await settle();
    expect(paths()).toEqual(["/w/app"]);
    expect(q(".explorer .tree")).not.toBeNull();
  });
});
