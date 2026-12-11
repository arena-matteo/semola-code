// The explorer in the mounted workbench (m1-explorer-multiroot, THINK decisions 3-6): empty
// state, folders added and removed, preview on click and kept on double click, the ARIA tree
// keyboard, hidden files, windowed rows, workspace files and the commands, against a fake backend.
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { flushSync, mount, unmount } from "svelte";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import Workbench from "./Workbench.svelte";
import { createLayoutStore } from "./layout/store";
import { createDocumentsStore, type DocumentsStore } from "../lib/editor/documents";
import { createCommandRegistry, type CommandRegistry } from "../lib/commands/registry";
import { createWorkspaceStore, type WorkspaceStore } from "../lib/workspace/workspace";
import { createExplorerTree, type ExplorerTree } from "../lib/explorer/tree";
import { createSettingsStore, type SettingsStore } from "../lib/settings/store";
import { explorerOptions } from "../lib/explorer/options.svelte";
import { openStartupWorkspace } from "./startup";
import type { AppInfo, DirEntry, ReadResult } from "../lib/ipc/types";
import { setCurrentLocale } from "../lib/i18n/state.svelte";

beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

const info: AppInfo = {
  version: "0.0.0",
  os: "linux",
  dataDir: "/opt/semola/data",
  dataDirIsPortable: true,
  dataDirWarnings: [],
  nativeQuestions: true,
};

const entry = (path: string, extra: Partial<DirEntry> = {}): DirEntry => ({
  name: path.slice(path.lastIndexOf("/") + 1),
  path,
  kind: "file",
  target: null,
  hidden: false,
  ...extra,
});
const folder = (path: string, extra: Partial<DirEntry> = {}) =>
  entry(path, { kind: "dir", ...extra });

const text = (body: string): ReadResult => ({
  text: body,
  encoding: "UTF-8",
  hadBom: false,
  hadErrors: false,
  eol: "lf",
  mixedEol: false,
  isBinary: false,
  size: body.length,
});

/** The fake disk: folder → entries. */
let disk: Record<string, DirEntry[]>;
let picks: (string | null)[];
let calls: [string, Record<string, unknown>][];
let logged: [string, Record<string, unknown>][];
let app: Record<string, unknown> | null = null;
let target: HTMLElement;
let docs: DocumentsStore;
let commands: CommandRegistry;
let workspace: WorkspaceStore;
let tree: ExplorerTree;
let settings: SettingsStore;

function render() {
  calls = [];
  logged = [];
  picks = [];
  disk = {
    "/p": [
      folder("/p/src"),
      folder("/p/.git", { hidden: true }),
      entry("/p/.env", { hidden: true }),
      entry("/p/a.txt"),
      entry("/p/b.txt"),
      entry("/p/out", { kind: "symlink", target: "outside" }),
    ],
    "/p/src": [entry("/p/src/main.ts")],
    "/q": [entry("/q/q.txt")],
  };
  mockIPC((cmd, payload) => {
    const args = (payload ?? {}) as Record<string, unknown>;
    if (cmd === "plugin:log|log" || cmd.startsWith("plugin:event|")) return null;
    if (cmd === "get_log_info") throw { code: "Internal", message: "no log" };
    calls.push([cmd, args]);
    switch (cmd) {
      case "pick_folder":
      case "pick_workspace_file":
        return picks.shift() ?? null;
      case "list_dir": {
        const path = args.path as string;
        if (!disk[path]) throw { code: "NotFound", message: "gone", path };
        return { path, entries: disk[path], skipped: 0 };
      }
      case "read_file":
        return text(`text of ${args.path as string}`);
      case "write_file":
        return { size: 1, mtime: 1 };
      case "open_workspace":
        return {
          path: args.path,
          folders: [
            { path: "/p", name: null, exists: true },
            { path: "/q", name: "Queue", exists: true },
          ],
          settings: { "explorer.showHiddenFiles": false },
          raw: { folders: [] },
        };
      case "save_workspace":
      case "close_workspace":
      case "set_dirty":
        return null;
      case "remove_root":
        return true;
      default:
        throw new Error(`unexpected ${cmd}`);
    }
  });
  docs = createDocumentsStore();
  commands = createCommandRegistry();
  settings = createSettingsStore({
    read: () => Promise.resolve({}),
    write: () => Promise.resolve(),
  });
  workspace = createWorkspaceStore({ settings: () => settings });
  tree = createExplorerTree();
  target = document.createElement("div");
  document.body.appendChild(target);
  app = mount(Workbench, {
    target,
    props: {
      info,
      error: null,
      store: createLayoutStore(),
      log: (name: string, fields: Record<string, unknown> = {}) => void logged.push([name, fields]),
      mac: false,
      documents: docs,
      commands,
      content: () => undefined,
      settings,
      workspace,
      tree,
    },
  });
  flushSync();
}

afterEach(() => {
  setCurrentLocale("en");
  if (app) unmount(app);
  app = null;
  target?.remove();
  clearMocks();
  explorerOptions.showHidden = true;
});

const q = (selector: string) => target.querySelector<HTMLElement>(selector);
const settle = async () => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
  flushSync();
};
const rowNames = () =>
  [...target.querySelectorAll<HTMLElement>('[role="treeitem"]')].map(
    (r) =>
      `${"  ".repeat(Number(r.getAttribute("aria-level")) - 1)}${r.querySelector(".name")!.textContent}`,
  );
const row = (path: string) => q(`[role="treeitem"][data-path="${path}"]`)!;
const names = () => calls.map(([c]) => c);
const treeEl = () => q('[role="tree"]')!;
const key = (k: string, init: KeyboardEventInit = {}) => {
  treeEl().dispatchEvent(
    new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }),
  );
  flushSync();
};

describe("explorer in the workbench", () => {
  it("empty state, Add Folder, a single folder opens expanded, folders first", async () => {
    render();
    expect(q(".explorer .empty")!.textContent).toContain("No folder open.");
    const [add, openWs] = [...q(".explorer .empty")!.querySelectorAll("button")];
    expect(add!.textContent).toBe("Add Folder…");
    expect(openWs!.textContent).toBe("Open Workspace…");
    picks.push("/p");
    add!.click();
    await settle();
    expect(calls[0]).toEqual(["pick_folder", { title: "Add Folder to Workspace" }]);
    expect(rowNames()).toEqual(["p", "  src", "  .git", "  .env", "  a.txt", "  b.txt", "  out"]);
    expect(row("/p").getAttribute("aria-expanded")).toBe("true");
    expect(row("/p/src").getAttribute("aria-expanded")).toBe("false");
    expect(row("/p/a.txt").hasAttribute("aria-expanded")).toBe(false);
    expect(row("/p/a.txt").getAttribute("aria-posinset")).toBe("4");
    expect(row("/p/a.txt").getAttribute("aria-setsize")).toBe("6");
    expect(row("/p/out").title).toContain("Link outside the workspace folders");
    // Cancelling the dialog adds nothing.
    q('.explorer .actions button[aria-label="Add Folder…"]')!.click();
    await settle();
    expect(workspace.state().folders).toHaveLength(1);
  });

  it("a click previews a file, a double click keeps it; folders toggle; outside links do nothing", async () => {
    render();
    picks.push("/p");
    await workspace.addFolder();
    await settle();
    row("/p/a.txt").click();
    await settle();
    expect(docs.current()).toMatchObject({ path: "/p/a.txt", preview: true });
    row("/p/b.txt").click();
    await settle();
    expect(docs.current()).toMatchObject({ path: "/p/b.txt", preview: true });
    expect(docs.current()!.path).toBe("/p/b.txt");
    expect(logged.filter(([n]) => n === "explorer.open")).toEqual([
      ["explorer.open", { preview: true, outcome: "opened" }],
      ["explorer.open", { preview: true, outcome: "opened" }],
    ]);
    row("/p/b.txt").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    expect(docs.current()).toMatchObject({ path: "/p/b.txt", preview: false });
    expect(row("/p/b.txt").getAttribute("aria-selected")).toBe("true");
    row("/p/src").click();
    await settle();
    expect(rowNames()).toContain("    main.ts");
    row("/p/src").click();
    await settle();
    expect(rowNames()).not.toContain("    main.ts");
    const reads = names().filter((n) => n === "read_file").length;
    row("/p/out").click();
    await settle();
    expect(names().filter((n) => n === "read_file").length).toBe(reads);
  });

  it("keyboard: arrows, Right/Left, Enter keeps, Space previews, type-ahead", async () => {
    render();
    picks.push("/p");
    await workspace.addFolder();
    await settle();
    treeEl().focus();
    key("ArrowDown");
    expect(treeEl().getAttribute("aria-activedescendant")).toBe(row("/p").id);
    key("ArrowDown");
    key("ArrowRight");
    await settle();
    expect(row("/p/src").getAttribute("aria-expanded")).toBe("true");
    key("ArrowRight");
    expect(tree.state().selected).toBe("/p/src/main.ts");
    key(" ");
    await settle();
    expect(docs.current()).toMatchObject({ path: "/p/src/main.ts", preview: true });
    key("ArrowLeft");
    expect(tree.state().selected).toBe("/p/src");
    key("ArrowLeft");
    expect(row("/p/src").getAttribute("aria-expanded")).toBe("false");
    key("b");
    expect(tree.state().selected).toBe("/p/b.txt");
    key("Enter");
    await settle();
    expect(docs.current()).toMatchObject({ path: "/p/b.txt", preview: false });
    key("End");
    expect(tree.state().selected).toBe("/p/out");
    key("Home");
    expect(tree.state().selected).toBe("/p");
  });

  it("hidden files follow the setting, also from a workspace file", async () => {
    render();
    await settings.update("explorer.showHiddenFiles", false);
    flushSync();
    picks.push("/p");
    await workspace.addFolder();
    await settle();
    expect(rowNames()).toEqual(["p", "  src", "  a.txt", "  b.txt", "  out"]);
    await settings.reset("explorer.showHiddenFiles");
    flushSync();
    expect(rowNames()).toContain("  .env");
    // The workspace file sets it to false.
    picks.push("/w/team.semola-workspace");
    await commands.run("workbench.action.openWorkspace", "palette");
    await settle();
    expect(rowNames()).toEqual(["p", "  src", "  a.txt", "  b.txt", "  out", "Queue"]);
    expect(q(".workspace-name")!.textContent).toBe("team");
  });

  it("the root menu removes a folder; Close Workspace empties the explorer", async () => {
    render();
    picks.push("/w/team.semola-workspace");
    await commands.run("workbench.action.openWorkspace", "palette");
    await settle();
    expect(rowNames()).toEqual(["p", "Queue"]); // two folders: both start collapsed
    row("/q").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 5, clientY: 5 }),
    );
    flushSync();
    const items = [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((i) => i.textContent!.trim())).toEqual([
      "Refresh",
      "Remove Folder from Workspace",
    ]);
    items[1]!.click();
    await settle();
    // The folder left opens expanded (a list_dir), as a single folder does.
    expect(calls.filter(([c]) => c !== "list_dir").slice(-2)).toEqual([
      ["remove_root", { path: "/q" }],
      ["save_workspace", { path: "/w/team.semola-workspace", json: { folders: [{ path: "/p" }] } }],
    ]);
    expect(rowNames()[0]).toBe("p");
    // A file's row has no menu.
    await tree.expand("/p");
    flushSync();
    row("/p/a.txt").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 5, clientY: 5 }),
    );
    flushSync();
    expect(q('[role="menu"]')).toBeNull();
    await commands.run("workbench.action.closeFolder", "palette");
    await settle();
    expect(names().at(-1)).toBe("close_workspace");
    expect(q(".explorer .empty")).not.toBeNull();
  });

  it("commands: palette entries, Remove Folder asks for a selection with several folders", async () => {
    render();
    const ids = commands.list().map((c) => c.id);
    for (const id of [
      "workbench.action.addRootFolder",
      "workbench.action.removeRootFolder",
      "workbench.action.openWorkspace",
      "workbench.action.saveWorkspaceAs",
      "workbench.action.closeFolder",
      "workbench.files.action.refreshFilesExplorer",
      "workbench.files.action.collapseExplorerFolders",
    ]) {
      expect(ids).toContain(id);
    }
    expect(commands.enabled("workbench.action.removeRootFolder")).toBe(false);
    picks.push("/w/team.semola-workspace");
    await commands.run("workbench.action.openWorkspace", "palette");
    await settle();
    await commands.run("workbench.action.removeRootFolder", "palette");
    await settle();
    expect(q(".statusbar")?.textContent ?? target.textContent).toContain(
      "Select a folder in the Explorer first.",
    );
    tree.select("/q");
    await commands.run("workbench.action.removeRootFolder", "palette");
    await settle();
    expect(workspace.state().folders.map((f) => f.path)).toEqual(["/p"]);
    // Save Workspace As.
    picks.push("/w/copy.semola-workspace");
    await commands.run("workbench.action.saveWorkspaceAs", "palette");
    await settle();
    expect(calls.at(-1)).toEqual([
      "save_workspace",
      { path: "/w/copy.semola-workspace", json: { folders: [{ path: "/p" }] } },
    ]);
    // Refresh and collapse.
    await tree.expand("/p");
    disk["/p"] = [entry("/p/new.txt")];
    await commands.run("workbench.files.action.refreshFilesExplorer", "palette");
    await settle();
    expect(rowNames()).toEqual(["p", "  new.txt"]);
    await commands.run("workbench.files.action.collapseExplorerFolders", "palette");
    await settle();
    expect(rowNames()).toEqual(["p"]);
  });

  it("saving the open workspace file in the editor reads it again", async () => {
    render();
    picks.push("/w/team.semola-workspace");
    await workspace.open();
    await settle();
    await docs.openPath("/w/team.semola-workspace");
    await settle();
    const opens = names().filter((n) => n === "open_workspace").length;
    q(".cm-content")!.focus();
    window.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "s",
        code: "KeyS",
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await settle();
    // Not modified: saving writes anyway.
    expect(names().filter((n) => n === "open_workspace").length).toBe(opens + 1);
    expect(calls.filter(([c]) => c === "open_workspace").at(-1)![1]).toEqual({
      path: "/w/team.semola-workspace",
      source: "reload",
    });
  });

  it("only the rows in view are in the DOM", async () => {
    render();
    disk["/big"] = Array.from({ length: 5000 }, (_, i) =>
      entry(`/big/f${String(i).padStart(4, "0")}.txt`),
    );
    picks.push("/big");
    await workspace.addFolder();
    await settle();
    const rendered = target.querySelectorAll('[role="treeitem"]').length;
    expect(rendered).toBeLessThan(100);
    expect(row("/big/f0001.txt").getAttribute("aria-setsize")).toBe("5000");
    expect(q(".rows")!.style.height).toBe(`${5001 * 22}px`);
    // The keyboard brings far rows into the DOM.
    treeEl().focus();
    key("End");
    flushSync();
    expect(row("/big/f4999.txt")).not.toBeNull();
    expect(treeEl().getAttribute("aria-activedescendant")).toBe(row("/big/f4999.txt").id);
  });

  it("the active file is revealed when its folder is listed; texts in Italian", async () => {
    render();
    setCurrentLocale("it");
    flushSync();
    expect(q(".explorer .empty")!.textContent).toContain("Nessuna cartella aperta.");
    picks.push("/p");
    await workspace.addFolder();
    await settle();
    await tree.expand("/p/src");
    tree.collapseAll();
    flushSync();
    await docs.openPath("/p/src/main.ts");
    await settle();
    expect(tree.state().selected).toBe("/p/src/main.ts");
    expect(rowNames()).toContain("    main.ts");
    expect(q('.explorer .actions button[aria-label="Aggiorna"]')).not.toBeNull();
  });

  it("the command line's workspace is applied before files", async () => {
    render();
    const opened = await openStartupWorkspace(workspace, async () => ({
      workspace: null,
      error: null,
      folders: ["/q"],
    }));
    await settle();
    expect(opened).toBe(true);
    expect(rowNames()).toEqual(["q", "  q.txt"]);
    await expect(
      openStartupWorkspace(workspace, () => Promise.reject(new Error("x"))),
    ).resolves.toBe(false);
    await expect(
      openStartupWorkspace(workspace, async () => ({ workspace: null, error: null, folders: [] })),
    ).resolves.toBe(false);
  });
});
