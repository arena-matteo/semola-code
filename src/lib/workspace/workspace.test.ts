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
    expect(ws.state().error).toContain(file.path);
    expect(names()).not.toContain("saveWorkspace");
    expect(names()).not.toContain("removeRoot");
    read();
    await again;
    expect(ws.state().error).toBeNull();
    await expect(ws.updateSetting("a", 1)).resolves.toBe("done");
    // Another project is not held by a file that does not answer.
    void ws.reloadIfOpen(file.path);
    await ws.close();
    await expect(ws.addFolder()).resolves.toBe("done");
  });

  it("a save refused after the file was read again puts nothing of before back", async () => {
    const edited = {
      ...file,
      folders: file.folders.map((f) => ({ ...f, exists: true })),
      raw: { ...(file.raw as object), mine: 1 },
    };
    const { io } = fakeIpc({ pickFolder: () => Promise.resolve("/gone") });
    for (const act of ["addFolder", "updateSetting"] as const) {
      const ws = createWorkspaceStore({ ipc: io });
      io.openWorkspace = () => Promise.resolve(file);
      await ws.openPath(file.path);
      let refuse: () => void = () => {};
      io.saveWorkspace = () =>
        new Promise((_, reject) => (refuse = () => reject({ code: "Exists", message: "x" })));
      const saving = act === "addFolder" ? ws.addFolder() : ws.updateSetting("a", 1);
      await vi.waitFor(() =>
        expect(ws.state().folders.at(-1)!.exists || act !== "addFolder").toBe(true),
      );
      await Promise.resolve();
      io.openWorkspace = () => Promise.resolve(edited);
      await ws.reloadIfOpen(file.path);
      refuse();
      await expect(saving).resolves.toBe("failed");
      expect(ws.state().raw).toEqual(edited.raw);
      expect(ws.state().folders).toEqual(edited.folders);
    }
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

  it("a missing folder chosen with Add Folder is saved, so it is the user's", async () => {
    const { io, calls } = fakeIpc({ pickFolder: () => Promise.resolve("/gone") });
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    await expect(ws.addFolder()).resolves.toBe("done");
    expect(calls.at(-1)![0]).toBe("saveWorkspace");
    expect(ws.state().folders.at(-1)).toMatchObject({ path: "/gone", exists: true });
    // Not saved: it can be chosen again.
    await ws.openPath(file.path);
    const save = io.saveWorkspace;
    io.saveWorkspace = () => Promise.reject({ code: "Io", message: "x" });
    await expect(ws.addFolder()).resolves.toBe("failed");
    expect(ws.state().folders.at(-1)).toMatchObject({ path: "/gone", exists: false });
    io.saveWorkspace = save;
    await expect(ws.addFolder()).resolves.toBe("done");
  });

  it("nothing is saved over a file written by hand that could not be read", async () => {
    const { io, names } = fakeIpc();
    const ws = createWorkspaceStore({ ipc: io });
    await ws.openPath(file.path);
    const read = io.openWorkspace;
    for (const error of [
      { code: "OutOfScope", message: "no", path: "/w/b" },
      { code: "Io", message: "invalid workspace file: x", path: file.path },
    ]) {
      io.openWorkspace = () => Promise.reject(error);
      await ws.reloadIfOpen(file.path);
      const shown = ws.state().error;
      for (const act of [
        () => ws.addFolder(),
        () => ws.removeFolder("/lib"),
        () => ws.updateSetting("a", 1),
        () => ws.save(),
      ]) {
        ws.dismissError();
        await expect(act()).resolves.toBe("failed");
        expect(ws.state().error).toBe(shown);
      }
      expect(ws.state().folders).toEqual(file.folders);
      expect(names()).not.toContain("saveWorkspace");
      expect(names()).not.toContain("removeRoot");
      expect(names()).not.toContain("pickFolder");
    }
    // Read again, by itself or chosen in its dialog: as before.
    io.openWorkspace = read;
    await ws.open();
    await expect(ws.addFolder()).resolves.toBe("done");
    expect(names()).toContain("saveWorkspace");
    // Save As is asked to the user, who may replace that file or leave it.
    io.openWorkspace = () => Promise.reject({ code: "Io", message: "x" });
    await ws.reloadIfOpen(file.path);
    await expect(ws.saveAs()).resolves.toBe("done");
    await expect(ws.save()).resolves.toBe("done");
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
