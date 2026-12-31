// The explorer in the mounted workbench (m1-explorer-multiroot, THINK decisions 3-6): empty
// state, folders added and removed, preview on click and kept on double click, the ARIA tree
// keyboard, hidden files, windowed rows, workspace files and the commands, against a fake backend.
// New File / New Folder (m1-explorer-create): the editable row, its messages and what follows.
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
import { explorerOptions, refreshIcons } from "../lib/explorer/options.svelte";
import { associations } from "../lib/languages";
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
const renamed: { from: string; to: string }[] = [];
/** The disk answers the search of the renamed folders when this ends. */
let answering: Promise<void> = Promise.resolve();
let picks: (string | null)[];
let calls: [string, Record<string, unknown>][];
type WatchedSet = { roots: string[]; files: string[]; exclude: string[] };
let watched: WatchedSet[];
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
  watched = [];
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
    if (cmd === "set_watched") {
      watched.push(args as WatchedSet);
      return { roots: 0, files: 0, ignored: 0, polled: 0 };
    }
    if (cmd === "get_log_info") throw { code: "Internal", message: "no log" };
    calls.push([cmd, args]);
    switch (cmd) {
      case "pick_folder":
      case "open_folder":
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
      case "follow_renamed_folders":
        return answering.then(() => renamed.splice(0));
      case "create_entry": {
        // The fake disk's create_entry: missing folders on the way, never over an entry;
        // folders first, as Rust lists them.
        const [parent, name, kind] = [args.parent, args.name, args.kind] as string[];
        const parts = name.split("/");
        const folders: string[] = [];
        let dir = parent;
        for (const segment of parts.slice(0, -1)) {
          const next = `${dir}/${segment}`;
          if (!disk[dir]!.some((e) => e.path === next)) {
            disk[dir]!.unshift(folder(next));
            disk[next] = [];
            folders.push(next);
          }
          dir = next;
        }
        const path = `${dir}/${parts.at(-1)!}`;
        if (disk[dir]!.some((e) => e.path === path)) throw { code: "Exists", message: "x", path };
        if (kind === "file") disk[dir]!.push(entry(path));
        else disk[dir]!.unshift(folder(path));
        if (kind === "folder") disk[path] = [];
        const warnings = /^aux/i.test(parts.at(-1)!)
          ? [{ issue: "reserved", segment: parts.at(-1)! }]
          : [];
        return { path, folders, warnings };
      }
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
  explorerOptions.colorNames = true;
  associations.set({});
  document.documentElement.removeAttribute("style");
  document.getElementById("test-palette")?.remove();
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
    picks.push("/p");
    q('.explorer .actions button[aria-label="Add Folder…"]')!.click();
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
      "New File…",
      "New Folder…",
      "Refresh",
      "Remove Folder from Workspace",
    ]);
    items[3]!.click();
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

  it("Refresh shows a folder renamed on the disk under its new name, open as it was", async () => {
    render();
    picks.push("/p", "/q");
    await workspace.addFolder();
    await workspace.addFolder();
    await tree.expand("/p");
    await settle();
    const inside = rowNames().filter((row) => row.startsWith(" "));
    expect(inside.length).toBeGreaterThan(0);
    disk["/new"] = disk["/p"]!.map((e) => ({ ...e, path: e.path.replace("/p/", "/new/") }));
    delete disk["/p"];
    renamed.push({ from: "/p", to: "/new" });
    await commands.run("workbench.files.action.refreshFilesExplorer", "palette");
    await settle();
    expect(rowNames()).toEqual(["new", ...inside, "q"]);
    expect(workspace.state().error).toBeNull();
  });

  it("Refresh lists a folder while the search of the renamed ones waits for a drive", async () => {
    render();
    picks.push("/p");
    await workspace.addFolder();
    await tree.expand("/p");
    let end = () => {};
    answering = new Promise((resolve) => (end = resolve));
    disk["/p"] = [entry("/p/fresh.txt")];
    const refreshing = commands.run("workbench.files.action.refreshFilesExplorer", "palette");
    await settle();
    expect(rowNames()).toEqual(["p", "  fresh.txt"]);
    end();
    await refreshing;
    answering = Promise.resolve();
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

  describe("icons and colors (m1-file-icons)", () => {
    const row = (path: string) => q(`[data-path="${path}"]`)!;
    const icon = (path: string) => row(path).querySelector<HTMLElement>(".file-icon")!;
    const nameColor = (path: string) => row(path).querySelector<HTMLElement>(".name")!.style.color;
    const rowsStyle = (name: string) => q(".explorer .rows")!.style.getPropertyValue(name);
    const setTheme = (values: Record<string, string>) => {
      for (const [name, value] of Object.entries(values))
        document.documentElement.style.setProperty(name, value);
    };
    const open = async () => {
      setTheme({
        "--wb-sidebar-bg": "#181818",
        "--wb-sidebar-text": "#cccccc",
        "--wb-syntax-function": "#dedba8",
        "--wb-syntax-type": "#4fc2b0",
      });
      render();
      disk["/p"]!.push(entry("/p/package.json"), entry("/p/page.tpl"));
      picks = ["/p"];
      await workspace.addFolder();
      await settle();
    };

    it("each entry has its icon; a folder's follows its state; the name is the same", async () => {
      await open();
      expect(icon("/p").dataset.shape).toBe("folder");
      expect(icon("/p/src").dataset.mark).toBe("code");
      expect(icon("/p/a.txt").dataset.shape).toBe("text");
      expect(icon("/p/package.json").dataset.shape).toBe("box");
      expect(icon("/p/.env").dataset.shape).toBe("key");
      const closed = icon("/p/src").innerHTML;
      row("/p/src").click();
      await settle();
      expect(icon("/p/src").innerHTML).not.toBe(closed);
      expect(icon("/p/src/main.ts").dataset.letters).toBe("TS");
      expect(row("/p/src/main.ts").querySelector(".name")!.textContent).toBe("main.ts");
    });

    it("the name has its icon's color; with the setting off only the icon has it", async () => {
      await open();
      expect(nameColor("/p/src")).toBe("var(--file-function, inherit)");
      expect(icon("/p/src").getAttribute("style")).toContain("--file-function");
      await settings.update("explorer.colorNames", false);
      flushSync();
      expect(nameColor("/p/src")).toBe("");
      expect(icon("/p/src").getAttribute("style")).toContain("--file-function");
      await settings.reset("explorer.colorNames");
      flushSync();
      expect(nameColor("/p/src")).toBe("var(--file-function, inherit)");
    });

    it("a hidden entry's colored name is faint by its color, not by opacity", async () => {
      await open();
      expect(nameColor("/p/.env")).toBe("var(--file-number-faint, inherit)");
      expect(row("/p/.env").querySelector(".name.colored")).not.toBeNull();
      expect(rowsStyle("--file-function-faint")).toMatch(/^#/);
      await settings.update("explorer.colorNames", false);
      flushSync();
      expect(row("/p/.env").querySelector(".name.colored")).toBeNull();
    });

    it("a new theme, a palette and files.associations show at once", async () => {
      await open();
      expect(rowsStyle("--file-function")).toBe("#dedba8");
      setTheme({ "--wb-syntax-function": "#ffee88" });
      await settle();
      expect(rowsStyle("--file-function")).toBe("#ffee88");
      const palette = document.createElement("style");
      palette.id = "test-palette";
      palette.textContent = ":root { --wb-syntax-c-function-call: #88ffcc; }";
      document.head.appendChild(palette);
      await settle();
      expect(rowsStyle("--file-function")).toBe("#88ffcc");
      associations.set({ "*.tpl": "php" });
      refreshIcons();
      flushSync();
      expect(icon("/p/page.tpl").dataset.letters).toBe("Ph");
    });

    it("the row for a new entry shows the icon of the name being typed", async () => {
      await open();
      row("/p/src").click();
      await settle();
      await commands.run("explorer.newFile", "palette");
      await settle();
      const input = q(".draft input") as HTMLInputElement;
      input.value = "main.py";
      input.dispatchEvent(new Event("input", { bubbles: true }));
      flushSync();
      expect(q(".draft .file-icon")!.dataset.letters).toBe("Py");
    });
  });

  it("with nothing open the explorer and Welcome show what can be done, with its key", async () => {
    render();
    const places = [".explorer .empty", "#editor-panel-welcome"];
    for (const place of places) {
      const items = [...q(place)!.querySelectorAll("button")].map((button) => [
        button.querySelector("span")!.textContent,
        button.querySelector("kbd")!.textContent,
      ]);
      expect(items, place).toEqual([
        ["Open Folder…", "Ctrl+Shift+O"],
        ["Open File…", "Ctrl+O"],
        ["New File", "Ctrl+N"],
        ["All Commands…", "Ctrl+Shift+P"],
      ]);
    }
    const ran: string[] = [];
    const run = commands.run.bind(commands);
    commands.run = (id, source) => {
      ran.push(`${id} ${source}`);
      return run(id, source);
    };
    const click = (place: string, id: string) => q(`${place} [data-start="${id}"]`)!.click();
    for (const place of places) click(place, "workbench.action.showCommands");
    click(places[0], "workbench.action.files.newUntitledFile");
    await settle();
    expect(ran).toEqual([
      "workbench.action.showCommands button",
      "workbench.action.showCommands button",
      "workbench.action.files.newUntitledFile button",
    ]);
    expect(docs.current()?.path).toBe("");
  });

  it("Open Folder in Welcome opens the folder in the explorer, also with the side bar hidden", async () => {
    render();
    await commands.run("workbench.action.toggleSidebarVisibility", "keyboard");
    await settle();
    expect(q(".explorer")).toBeNull();
    const button = q('#editor-panel-welcome [data-start="workbench.action.files.openFolder"]')!;
    // Cancelled: nothing moves.
    button.click();
    await settle();
    expect(q(".explorer")).toBeNull();
    picks.push("/p");
    button.click();
    await settle();
    expect(row("/p").getAttribute("aria-expanded")).toBe("true");
    expect(workspace.state().folders.map((folder) => folder.path)).toEqual(["/p"]);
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

describe("file watching in the workbench", () => {
  it("Rust watches the workspace folders and open files, without the excluded folders", async () => {
    render();
    expect(watched).toEqual([
      { roots: [], files: [], exclude: [".git", "node_modules", "target"] },
    ]);
    picks.push("/p");
    await workspace.addFolder();
    await settle();
    row("/p/a.txt").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await settle();
    await settings.update("files.watcherExclude", ["dist"]);
    await settle();
    expect(watched.slice(1)).toEqual([
      { roots: ["/p"], files: [], exclude: [".git", "node_modules", "target"] },
      { roots: ["/p"], files: ["/p/a.txt"], exclude: [".git", "node_modules", "target"] },
      { roots: ["/p"], files: ["/p/a.txt"], exclude: ["dist"] },
    ]);
    await settings.reset("files.watcherExclude");
    await settle();
    expect(watched.at(-1)!.exclude).toEqual([".git", "node_modules", "target"]);
  });
});

describe("New File and New Folder in the explorer", () => {
  const draft = () => q(".explorer .draft input") as HTMLInputElement | null;
  const messages = () =>
    [...target.querySelectorAll<HTMLElement>(".explorer .draft-messages div")].map((m) => [
      m.classList.contains("msg-error") ? "error" : "warning",
      m.textContent!.trim(),
    ]);
  const type = (value: string) => {
    draft()!.value = value;
    draft()!.dispatchEvent(new Event("input", { bubbles: true }));
    flushSync();
  };
  const press = (k: string) => {
    draft()!.dispatchEvent(
      new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }),
    );
    flushSync();
  };
  const created = () => calls.filter(([c]) => c === "create_entry").map(([, a]) => a);
  async function oneFolder() {
    render();
    picks.push("/p");
    await workspace.addFolder();
    await settle();
  }

  it("the title-bar button types the name under the folder; Enter creates and opens the file", async () => {
    await oneFolder();
    q('.explorer .actions button[aria-label="New File…"]')!.click();
    await settle();
    expect(draft()).not.toBeNull();
    expect(document.activeElement).toBe(draft());
    expect(draft()!.getAttribute("aria-label")).toBe("Name of the new file");
    // The row sits right under its folder, one level in; the rows after it move down.
    const top = (el: HTMLElement) => parseInt(el.style.top, 10);
    expect(top(draft()!.parentElement!)).toBe(top(row("/p")) + 22);
    expect(top(row("/p/src"))).toBe(top(row("/p")) + 44);
    type(".env.local");
    expect(messages()).toEqual([]);
    press("Enter");
    await settle();
    expect(created()).toEqual([{ parent: "/p", name: ".env.local", kind: "file" }]);
    expect(draft()).toBeNull();
    expect(rowNames()).toContain("  .env.local");
    expect(row("/p/.env.local").getAttribute("aria-selected")).toBe("true");
    expect(docs.current()).toMatchObject({ path: "/p/.env.local", preview: false });
    expect(top(row("/p/src"))).toBe(top(row("/p")) + 22);
  });

  it("shows errors while typing, warns about Windows names, keeps Rust's refusal; Esc and blur cancel", async () => {
    await oneFolder();
    await commands.run("explorer.newFile", "palette");
    await settle();
    type("a/../b");
    expect(messages()).toEqual([["error", "“..” cannot be used as a name."]]);
    expect(draft()!.getAttribute("aria-invalid")).toBe("true");
    press("Enter");
    await settle();
    expect(created()).toEqual([]);
    expect(draft()).not.toBeNull();
    // A name taken already: Rust refuses, the row stays with the message.
    type("a.txt");
    expect(messages()).toEqual([]);
    press("Enter");
    await settle();
    expect(created()).toEqual([{ parent: "/p", name: "a.txt", kind: "file" }]);
    expect(messages()).toEqual([["error", "“a.txt” already exists here: choose another name."]]);
    // Messages wrap in full, with their own style only (no ellipsis, no banner class).
    const line = q(".explorer .draft-messages div")!;
    expect(line.className).not.toMatch(/(^|\s)error(\s|$)/);
    expect(line.hasAttribute("title")).toBe(false);
    expect(getComputedStyle(line).whiteSpace).toBe("normal");
    expect(getComputedStyle(line).textOverflow).not.toBe("ellipsis");
    type("a2.txt");
    expect(messages()).toEqual([]);
    // Keys typed in the row are not the tree's (no type-ahead, no arrows).
    press("ArrowDown");
    expect(document.activeElement).toBe(draft());
    press("Escape");
    await settle();
    expect(draft()).toBeNull();
    // A Windows-reserved name on Linux: a warning, and Enter creates it.
    await commands.run("explorer.newFile", "palette");
    await settle();
    type("aux.txt");
    expect(messages()).toEqual([
      ["warning", "Not usable on Windows: “aux.txt” is a name reserved by Windows."],
    ]);
    press("Enter");
    await settle();
    expect(created().at(-1)).toEqual({ parent: "/p", name: "aux.txt", kind: "file" });
    expect(rowNames()).toContain("  aux.txt");
    // Leaving the row cancels it; an empty name with Enter too.
    await commands.run("explorer.newFolder", "palette");
    await settle();
    draft()!.dispatchEvent(new FocusEvent("blur"));
    flushSync();
    expect(draft()).toBeNull();
    await commands.run("explorer.newFolder", "palette");
    await settle();
    press("Enter");
    await settle();
    expect(draft()).toBeNull();
    expect(created()).toHaveLength(2);
  });

  it("the rows after the name row move down by the messages' measured height", async () => {
    const real = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    // A long message wrapped onto three lines: 50 px.
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("draft-messages") ? 50 : 0;
      },
    });
    try {
      await oneFolder();
      await commands.run("explorer.newFile", "palette");
      await settle();
      const top = (el: HTMLElement) => parseInt(el.style.top, 10);
      // The name row (22) and src's own row (22), then the 50 px of messages.
      expect(top(row("/p/src"))).toBe(top(row("/p")) + 44);
      type("aux.txt");
      await settle();
      expect(top(row("/p/src"))).toBe(top(row("/p")) + 44 + 50);
      type("ok.txt");
      await settle();
      expect(top(row("/p/src"))).toBe(top(row("/p")) + 44);
    } finally {
      if (real) Object.defineProperty(HTMLElement.prototype, "offsetHeight", real);
    }
  });

  it("New Folder from a folder's menu creates nested folders, expanded and selected", async () => {
    await oneFolder();
    row("/p/src").dispatchEvent(
      new MouseEvent("contextmenu", { bubbles: true, clientX: 5, clientY: 5 }),
    );
    flushSync();
    const items = [...target.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    expect(items.map((i) => i.textContent!.trim())).toEqual([
      "New File…",
      "New Folder…",
      "Refresh",
    ]);
    items[1]!.click();
    await settle();
    // The folder opens first; the row goes under it.
    expect(rowNames()).toContain("    main.ts");
    expect(draft()!.getAttribute("aria-label")).toBe("Name of the new folder");
    type("x/y");
    press("Enter");
    await settle();
    expect(created()).toEqual([{ parent: "/p/src", name: "x/y", kind: "folder" }]);
    expect(rowNames().slice(1, 5)).toEqual(["  src", "    x", "      y", "    main.ts"]);
    expect(row("/p/src/x/y").getAttribute("aria-selected")).toBe("true");
    expect(names()).not.toContain("read_file");
    // A file selected: the new entry goes in its folder.
    tree.select("/p/src/main.ts");
    await commands.run("explorer.newFile", "palette");
    await settle();
    type("Makefile");
    press("Enter");
    await settle();
    expect(created().at(-1)).toEqual({ parent: "/p/src", name: "Makefile", kind: "file" });
  });

  it("the commands need a folder: none, or several without a selection", async () => {
    render();
    expect(commands.list().map((c) => c.id)).toEqual(
      expect.arrayContaining(["explorer.newFile", "explorer.newFolder"]),
    );
    expect(commands.enabled("explorer.newFile")).toBe(false);
    picks.push("/w/team.semola-workspace");
    await commands.run("workbench.action.openWorkspace", "palette");
    await settle();
    expect(commands.enabled("explorer.newFile")).toBe(true);
    await commands.run("explorer.newFile", "palette");
    await settle();
    expect(draft()).toBeNull();
    expect(target.textContent).toContain("Select a folder in the Explorer first.");
    tree.select("/q");
    await commands.run("explorer.newFolder", "palette");
    await settle();
    expect(draft()).not.toBeNull();
    expect(row("/q").getAttribute("aria-expanded")).toBe("true");
  });

  it("texts in Italian", async () => {
    setCurrentLocale("it");
    await oneFolder();
    expect(q('.explorer .actions button[aria-label="Nuovo file…"]')).not.toBeNull();
    await commands.run("explorer.newFile", "palette");
    await settle();
    type("con");
    expect(messages()).toEqual([
      ["warning", "Non utilizzabile su Windows: “con” è un nome riservato da Windows."],
    ]);
  });
});
