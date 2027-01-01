// The workspace store (m1-explorer-multiroot, THINK decision 3) against a fake Rust side.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_WORKSPACE_NAME,
  createWorkspaceStore,
  isWorkspaceFile,
  lastSegment,
  type WorkspaceIpc,
} from "./workspace";
import type { WorkspaceFile } from "../ipc/types";
import { createSettingsStore } from "../settings/store";
import { setCurrentLocale } from "../i18n/state.svelte";

afterEach(() => setCurrentLocale("en"));

const file: WorkspaceFile = {
  path: "/w/team.semola-workspace",
  folders: [
    { path: "/w/app", name: null, exists: true },
    { path: "/lib", name: "Library", exists: true },
    { path: "/gone", name: null, exists: false },
  ],
  settings: { "ui.colorScheme": "dark" },
  raw: { folders: [], settings: { "ui.colorScheme": "dark" }, extensions: { keep: 1 } },
};

function fakeIpc(over: Partial<WorkspaceIpc> = {}) {
  const calls: [string, unknown[]][] = [];
  const record =
    <T>(name: string, answer: (...args: never[]) => T) =>
    (...args: unknown[]) => {
      calls.push([name, args]);
      return Promise.resolve(answer(...(args as never[])));
    };
  const io = {
    listDir: record("listDir", () => ({ path: "", entries: [], skipped: 0 })),
    pickFolder: record("pickFolder", () => "/new"),
    pickWorkspaceFile: record("pickWorkspaceFile", () => "/w/team.semola-workspace"),
    openWorkspace: record("openWorkspace", () => file),
    saveWorkspace: record("saveWorkspace", () => undefined),
    removeRoot: record("removeRoot", () => true),
    closeWorkspace: record("closeWorkspace", () => undefined),
    getStartupWorkspace: record("getStartupWorkspace", () => ({
      workspace: null,
      error: null,
      folders: [],
    })),
    ...over,
  } as WorkspaceIpc;
  return { io, calls, names: () => calls.map(([n]) => n) };
}

const settingsStore = () =>
  createSettingsStore({ read: () => Promise.resolve({}), write: () => Promise.resolve() });

describe("workspace store", () => {
  it("helpers", () => {
    expect(lastSegment("/a/b/c")).toBe("c");
    expect(lastSegment("C:\\a\\proj\\")).toBe("proj");
    expect(lastSegment("/")).toBe("/");
    expect(isWorkspaceFile("/x/A.SEMOLA-WORKSPACE")).toBe(true);
    expect(isWorkspaceFile("/x/a.json")).toBe(false);
  });

  it("opens a workspace file: folders, file, settings layer; keeps unknown keys on save", async () => {
    const { io, calls } = fakeIpc();
    const settings = settingsStore();
    const ws = createWorkspaceStore({ ipc: io, settings: () => settings });
    await expect(ws.open()).resolves.toBe("done");
    expect(calls[0]).toEqual([
      "pickWorkspaceFile",
      [{ save: false, title: "Open Workspace", filterName: "Semola Code workspace" }],
    ]);
    expect(calls[1]).toEqual(["openWorkspace", ["/w/team.semola-workspace", "dialog"]]);
    expect(ws.state()).toMatchObject({ file: file.path, error: null });
    expect(ws.state().folders).toHaveLength(3);
    expect(settings.get("ui.colorScheme")).toBe("dark");
    expect(ws.folderName(file.folders[0]!)).toBe("app");
    expect(ws.folderName(file.folders[1]!)).toBe("Library");
    // Other keys are kept; the missing folder too, but not for a new file.
    expect(ws.serialize(false)).toMatchObject({
      folders: [{ path: "/w/app" }, { path: "/lib", name: "Library" }],
    });
    expect(ws.serialize()).toEqual({
      folders: [{ path: "/w/app" }, { path: "/lib", name: "Library" }, { path: "/gone" }],
      settings: { "ui.colorScheme": "dark" },
      extensions: { keep: 1 },
    });
    await expect(ws.close()).resolves.toBe("done");
    expect(ws.state()).toEqual({ file: null, folders: [], raw: {}, error: null });
    expect(settings.get("ui.colorScheme")).toBe("system");
  });

  it("cancelled dialogs change nothing", async () => {
    const { io, names } = fakeIpc({
      pickFolder: () => Promise.resolve(null),
      pickWorkspaceFile: () => Promise.resolve(null),
    });
    const ws = createWorkspaceStore({ ipc: io });
    await expect(ws.addFolder()).resolves.toBe("cancelled");
    await expect(ws.open()).resolves.toBe("cancelled");
    await expect(ws.saveAs()).resolves.toBe("cancelled");
    await expect(ws.save()).resolves.toBe("cancelled"); // untitled
    await expect(ws.removeFolder("/nope")).resolves.toBe("cancelled");
    expect(names()).toEqual([]);
    expect(ws.state().folders).toEqual([]);
  });

  it("adds and removes folders; an untitled workspace is not saved, a titled one at once", async () => {
    const { io, calls, names } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await expect(ws.addFolder()).resolves.toBe("done");
    expect(calls[0]).toEqual(["pickFolder", ["Add Folder to Workspace"]]);
    await expect(ws.addFolder()).resolves.toBe("exists");
    expect(ws.state().folders).toEqual([{ path: "/new", name: null, exists: true }]);
    expect(names()).not.toContain("saveWorkspace");
    // Save As: suggested name, then the file.
    await expect(ws.saveAs()).resolves.toBe("done");
    expect(calls.find(([n]) => n === "pickWorkspaceFile")![1]).toEqual([
      {
        save: true,
        title: "Save Workspace As",
        filterName: "Semola Code workspace",
        suggestedName: DEFAULT_WORKSPACE_NAME,
      },
    ]);
    expect(calls.at(-1)).toEqual([
      "saveWorkspace",
      ["/w/team.semola-workspace", { folders: [{ path: "/new" }] }],
    ]);
    expect(ws.state().file).toBe("/w/team.semola-workspace");
    // Now removing saves at once.
    await expect(ws.removeFolder("/new")).resolves.toBe("done");
    expect(calls.slice(-2)).toEqual([
      ["removeRoot", ["/new"]],
      ["saveWorkspace", ["/w/team.semola-workspace", { folders: [] }]],
    ]);
    await ws.saveAs();
    expect(calls.at(-2)![1]).toMatchObject([{ suggestedName: "team.semola-workspace" }]);
  });

  it("errors are translated and kept until dismissed; a broken file keeps the folders", async () => {
    const { io } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await ws.addFolder();
    io.openWorkspace = () =>
      Promise.reject({ code: "Io", message: "invalid workspace file: x", path: "/w/b" });
    await expect(ws.openPath("/w/b.semola-workspace")).resolves.toBe("failed");
    expect(ws.state().error).toContain("invalid workspace file");
    expect(ws.state().folders).toHaveLength(1);
    ws.dismissError();
    expect(ws.state().error).toBeNull();
    io.pickFolder = () => Promise.reject({ code: "OutOfScope", message: "no" });
    await expect(ws.addFolder()).resolves.toBe("failed");
    expect(ws.state().error).not.toBeNull();
  });

  it("reloads only the open workspace file after it is saved in the editor", async () => {
    const { io, calls } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await expect(ws.reloadIfOpen(file.path)).resolves.toBe(false);
    await ws.openPath(file.path);
    await expect(ws.reloadIfOpen("/w/other.semola-workspace")).resolves.toBe(false);
    await expect(ws.reloadIfOpen(file.path)).resolves.toBe(true);
    expect(calls.at(-1)).toEqual(["openWorkspace", [file.path, "reload"]]);
  });

  it("a folder written in the open file by hand: the folders stay, the message says what to do", async () => {
    const { io } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    io.openWorkspace = () => Promise.reject({ code: "OutOfScope", message: "no", path: "/w/b" });
    await expect(ws.reloadIfOpen(file.path)).resolves.toBe(true);
    expect(ws.state().error).toContain("/w/b");
    expect(ws.state().error).toContain("Open Workspace…");
    expect(ws.state().folders).toEqual(file.folders);
    setCurrentLocale("it");
    await ws.reloadIfOpen(file.path);
    expect(ws.state().error).toContain("Apri workspace…");
  });

  it("what is open is not saved while its file is read again", async () => {
    const { io, names } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    let read: () => void = () => {};
    io.openWorkspace = () => new Promise((resolve) => (read = () => resolve(file)));
    const again = ws.reloadIfOpen(file.path);
    // The values these were given may be of before the edit: refused, not kept waiting.
    await expect(ws.updateSetting("a", 1)).resolves.toBe("failed");
    await expect(ws.addFolder()).resolves.toBe("failed");
    await expect(ws.removeFolder("/lib")).resolves.toBe("failed");
    await expect(ws.save()).resolves.toBe("failed");
    expect(ws.state().error).toContain(file.path);
    for (const name of ["saveWorkspace", "pickFolder", "removeRoot"]) {
      expect(names()).not.toContain(name);
    }
    read();
    await again;
    expect(ws.state()).toMatchObject({ error: null, folders: file.folders, raw: file.raw });
    await expect(ws.updateSetting("a", 1)).resolves.toBe("done");
    // Nor while the folder dialog is open.
    const pick = io.pickFolder;
    io.pickFolder = (title) => {
      void ws.reloadIfOpen(file.path);
      return pick(title);
    };
    await expect(ws.addFolder()).resolves.toBe("failed");
    expect(ws.state().folders).toEqual(file.folders);
    io.pickFolder = pick;
    // A reading that does not answer holds nothing once a later one did, or the file was opened
    // again, nor another project.
    const hangs = io.openWorkspace;
    const answers = () => Promise.resolve(file);
    io.openWorkspace = answers;
    await ws.reloadIfOpen(file.path);
    await expect(ws.save()).resolves.toBe("done");
    io.openWorkspace = hangs;
    void ws.reloadIfOpen(file.path);
    await ws.close();
    await expect(ws.addFolder()).resolves.toBe("done");
    io.openWorkspace = answers;
    await ws.openPath(file.path);
    await expect(ws.save()).resolves.toBe("done");
  });

  it("the answer of an older reading does not end the last one", async () => {
    const { io } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    const answers: (() => void)[] = [];
    io.openWorkspace = () => new Promise((resolve) => answers.push(() => resolve(file)));
    const readings = [ws.reloadIfOpen(file.path), ws.reloadIfOpen(file.path)];
    answers[0]!();
    await readings[0];
    await expect(ws.updateSetting("a", 1)).resolves.toBe("failed");
    answers[1]!();
    await readings[1];
    await expect(ws.updateSetting("a", 1)).resolves.toBe("done");
  });

  it("a folder removed while the file is read again leaves, or stays as the file says", async () => {
    for (const succeeds of [true, false]) {
      const { io } = fakeIpc();
      const ws = createWorkspaceStore({ ipc: io });
      await ws.openPath(file.path);
      let removed: () => void = () => {};
      let end: () => void = () => {};
      io.removeRoot = () => new Promise((resolve) => (removed = () => resolve(undefined as never)));
      const removing = ws.removeFolder("/lib");
      io.openWorkspace = () =>
        new Promise((resolve, reject) => {
          end = () => (succeeds ? resolve(file) : reject({ code: "Io", message: "x" }));
        });
      const read = ws.reloadIfOpen(file.path);
      removed();
      await Promise.resolve();
      expect(ws.state().folders).toEqual(file.folders);
      // Told at once, whatever the reading does.
      await expect(removing).resolves.toBe("failed");
      expect(ws.state().error).toContain(file.path);
      end();
      await read;
      await Promise.resolve();
      expect(ws.state().folders.some((f) => f.path === "/lib")).toBe(succeeds);
    }
  });

  it("a file picked while the last project was still looked for opens", async () => {
    const { io } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    let picked: () => void = () => {};
    io.pickWorkspaceFile = () => new Promise((resolve) => (picked = () => resolve(file.path)));
    const opening = ws.open();
    ws.applyStartup({ folders: ["/last"], files: [], workspace: null, error: null } as never);
    expect(ws.state().folders).toHaveLength(1);
    picked();
    await expect(opening).resolves.toBe("done");
    expect(ws.state().file).toBe(file.path);
  });

  it("the file read again does not take the place of the one opened meanwhile", async () => {
    const { io } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    let answer: () => void = () => {};
    io.openWorkspace = () => new Promise((resolve) => (answer = () => resolve(file)));
    const reload = ws.reloadIfOpen(file.path);
    io.openWorkspace = (path) => Promise.resolve({ ...file, path });
    await ws.openPath("/w/other.semola-workspace");
    answer();
    await reload;
    expect(ws.state().file).toBe("/w/other.semola-workspace");
  });

  it("a file that Rust drops, as something else was opened since, changes nothing", async () => {
    const { io } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    io.openFolder = () => Promise.resolve("/b");
    await ws.openFolder();
    io.openWorkspace = () => Promise.resolve(null);
    await expect(ws.open()).resolves.toBe("cancelled");
    expect(ws.state()).toMatchObject({ file: null, error: null, folders: [{ path: "/b" }] });
  });

  it("the failure of an earlier reading is not said after a later one succeeded", async () => {
    const { io } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    let fail: () => void = () => {};
    io.openWorkspace = () =>
      new Promise((_, reject) => (fail = () => reject({ code: "Io", message: "x" })));
    const first = ws.reloadIfOpen(file.path);
    io.openWorkspace = () => Promise.resolve(file);
    await ws.reloadIfOpen(file.path);
    fail();
    await first;
    expect(ws.state().error).toBeNull();
    // Nor in the project opened meanwhile, nor in the place of a later reason.
    io.openWorkspace = () =>
      new Promise((_, reject) => (fail = () => reject({ code: "Io", message: "old" })));
    const older = ws.reloadIfOpen(file.path);
    const failOlder = fail;
    const newer = ws.reloadIfOpen(file.path);
    io.openWorkspace = () => Promise.reject({ code: "Io", message: "new" });
    await ws.reloadIfOpen(file.path);
    const shown = ws.state().error;
    failOlder();
    fail();
    await Promise.all([older, newer]);
    expect(ws.state().error).toBe(shown);
    io.openWorkspace = () =>
      new Promise((_, reject) => (fail = () => reject({ code: "Io", message: "x" })));
    const left = ws.reloadIfOpen(file.path);
    await ws.close();
    fail();
    await left;
    expect(ws.state().error).toBeNull();
    io.openWorkspace = () => Promise.resolve(file);
    await ws.openPath(file.path);
    // One that failed does not stop the saves: Rust knows what the file holds.
    io.openWorkspace = () => Promise.reject({ code: "Io", message: "x" });
    await ws.reloadIfOpen(file.path);
    expect(ws.state().error).not.toBeNull();
    await expect(ws.updateSetting("a", 1)).resolves.toBe("done");
  });

  it("a save refused after the file was read again puts nothing of before back", async () => {
    const edited = { ...file, raw: { ...(file.raw as object), mine: 1 } };
    const { io } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    let refuse: () => void = () => {};
    io.saveWorkspace = () =>
      new Promise((_, reject) => (refuse = () => reject({ code: "Exists", message: "x" })));
    const saving = ws.updateSetting("a", 1);
    io.openWorkspace = () => Promise.resolve(edited);
    await ws.reloadIfOpen(file.path);
    refuse();
    await expect(saving).resolves.toBe("failed");
    expect(ws.state().raw).toEqual(edited.raw);
  });

  it("says that a file changed on the disk was not saved over", async () => {
    const { io, calls } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    io.saveWorkspace = () => Promise.reject({ code: "Exists", message: "x", path: file.path });
    await expect(ws.updateSetting("a", 1)).resolves.toBe("failed");
    expect(ws.state().error).toContain("Open Workspace…");
    expect(ws.state().raw).toEqual(file.raw);
    expect(calls.map(([name]) => name)).not.toContain("saveWorkspace");
  });

  it("a missing folder chosen with Add Folder opens, also if the file cannot be saved", async () => {
    const { io } = fakeIpc({ pickFolder: () => Promise.resolve("/gone") });
    io.saveWorkspace = () => Promise.reject({ code: "OutOfScope", message: "x" });
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    await expect(ws.addFolder()).resolves.toBe("done");
    expect(ws.state().folders.at(-1)).toMatchObject({ path: "/gone", exists: true });
  });

  it("applies the command line's workspace and folders, once each", () => {
    const { io } = fakeIpc();
    const settings = settingsStore();
    const ws = createWorkspaceStore({ ipc: io, settings: () => settings });
    ws.applyStartup({ workspace: file, error: null, folders: ["/w/app", "/extra"] });
    expect(ws.state().folders.map((f) => f.path)).toEqual(["/w/app", "/lib", "/gone", "/extra"]);
    expect(settings.get("ui.colorScheme")).toBe("dark");
    const other = createWorkspaceStore({ ipc: io });
    other.applyStartup({
      workspace: null,
      error: { code: "Io", message: "invalid workspace file: eof" },
      folders: ["/a"],
    });
    expect(other.state().error).toContain("invalid workspace file");
    expect(other.state().folders).toEqual([{ path: "/a", name: null, exists: true }]);
    vi.fn();
  });

  it("saving the same file sends missing folders back; Save As to a new file does not", async () => {
    const { io, calls } = fakeIpc({
      pickWorkspaceFile: () => Promise.resolve("/w/copy.semola-workspace"),
    });
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    await ws.save();
    expect((calls.at(-1)![1][1] as { folders: unknown[] }).folders).toHaveLength(3);
    await ws.saveAs();
    expect(calls.at(-1)).toEqual([
      "saveWorkspace",
      [
        "/w/copy.semola-workspace",
        expect.objectContaining({
          folders: [{ path: "/w/app" }, { path: "/lib", name: "Library" }],
        }),
      ],
    ]);
  });

  it("speaks Italian in the dialogs", async () => {
    setCurrentLocale("it");
    const { io, calls } = fakeIpc();
    await createWorkspaceStore({ ipc: io }).open();
    expect(calls[0]![1]).toEqual([
      { save: false, title: "Apri workspace", filterName: "Workspace di Semola Code" },
    ]);
  });

  // m1-language-picker (THINK decision 4): files.associations goes to the workspace file.
  it("updates one workspace setting and saves the file; untitled: cancelled; failure: undone", async () => {
    const { io, calls } = fakeIpc();
    const settings = settingsStore();
    const ws = createWorkspaceStore({ ipc: io, settings: () => settings });
    await expect(ws.updateSetting("files.associations", { "*.txt": "json" })).resolves.toBe(
      "cancelled",
    );
    await ws.open();
    await expect(ws.updateSetting("files.associations", { "*.txt": "json" })).resolves.toBe("done");
    expect(calls.at(-1)).toEqual([
      "saveWorkspace",
      [
        "/w/team.semola-workspace",
        expect.objectContaining({
          settings: { "ui.colorScheme": "dark", "files.associations": { "*.txt": "json" } },
          extensions: { keep: 1 },
        }),
      ],
    ]);
    expect(settings.get("files.associations")).toEqual({ "*.txt": "json" });
    await ws.updateSetting("files.associations", undefined);
    expect(settings.get("files.associations")).toEqual({});
    io.saveWorkspace = () => Promise.reject(new Error("disk full"));
    await expect(ws.updateSetting("ui.colorScheme", "light")).resolves.toBe("failed");
    expect(ws.serialize().settings).toEqual({ "ui.colorScheme": "dark" });
    expect(settings.get("ui.colorScheme")).toBe("dark");
  });
});
