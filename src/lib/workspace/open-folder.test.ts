// Open Folder… and Close Folder and Open Another… (m1-layout-persistence, THINK decisions 14, 15).
import { describe, expect, it, vi } from "vitest";
import { createSettingsStore } from "../settings/store";
import { createWorkspaceStore, type WorkspaceIpc } from "./workspace";

function open(answers: { folder?: () => Promise<string | null>; close?: () => Promise<void> }) {
  const calls: string[] = [];
  const ipc = {
    openFolder: (title: string) => {
      calls.push(`open:${title}`);
      return (answers.folder ?? (() => Promise.resolve("/new")))();
    },
    closeWorkspace: () => {
      calls.push("close");
      return (answers.close ?? (() => Promise.resolve()))();
    },
    openWorkspace: async (path: string) => ({
      path,
      folders: [{ path: "/a", name: "A", exists: true }],
      settings: { "ui.colorScheme": "dark" },
      raw: { extra: 1 },
    }),
  } as unknown as WorkspaceIpc;
  const settings = createSettingsStore({
    read: () => Promise.resolve({}),
    write: () => Promise.resolve(),
  });
  const workspace = createWorkspaceStore({ ipc, settings: () => settings });
  return { workspace, settings, calls };
}

const failure = () => Promise.reject({ code: "NotFound", message: "gone", path: "/new" });

describe("open folder", () => {
  it("takes the place of the workspace, its file and its settings", async () => {
    const { workspace, settings, calls } = open({});
    await workspace.openPath("/w.semola-workspace");
    expect(settings.get("ui.colorScheme")).toBe("dark");
    expect(await workspace.openFolder()).toBe("done");
    expect(workspace.state()).toEqual({
      file: null,
      folders: [{ path: "/new", name: null, exists: true }],
      raw: {},
      error: null,
    });
    expect(settings.get("ui.colorScheme")).toBe("system");
    expect(calls).toEqual(["open:Open Folder"]);
  });

  it("leaves the workspace when it is cancelled or fails", async () => {
    for (const [folder, outcome] of [
      [() => Promise.resolve(null), "cancelled"],
      [failure, "failed"],
    ] as const) {
      const { workspace } = open({ folder });
      await workspace.openPath("/w.semola-workspace");
      expect(await workspace.openFolder()).toBe(outcome);
      expect(workspace.state().file).toBe("/w.semola-workspace");
      expect(workspace.state().error === null).toBe(outcome === "cancelled");
    }
  });

  it("close and open another: closed before the dialog, whatever it answers", async () => {
    const { workspace, calls } = open({ folder: () => Promise.resolve(null) });
    expect(await workspace.closeAndOpenFolder()).toBe("cancelled");
    expect(calls).toEqual(["open:Open Folder"]);
    await workspace.openPath("/w.semola-workspace");
    expect(await workspace.closeAndOpenFolder()).toBe("cancelled");
    expect(calls).toEqual(["open:Open Folder", "close", "open:Open Folder"]);
    expect(workspace.state()).toEqual({ file: null, folders: [], raw: {}, error: null });
  });

  it("asks for nothing when the project cannot be closed", async () => {
    const { workspace, calls } = open({ close: failure });
    await workspace.openPath("/w.semola-workspace");
    expect(await workspace.closeAndOpenFolder()).toBe("failed");
    expect(calls).toEqual(["close"]);
    expect(workspace.state().file).toBe("/w.semola-workspace");
  });
});

describe("a save that ends after another project was opened", () => {
  it("does not bring its file back", async () => {
    for (const act of ["save", "removeFolder", "updateSetting"] as const) {
      let end = () => {};
      const saved: string[] = [];
      const ipc = {
        openFolder: async () => "/b",
        removeRoot: async () => true,
        saveWorkspace: (file: string) => {
          saved.push(file);
          return new Promise<void>((resolve) => (end = resolve));
        },
        openWorkspace: async (path: string) => ({
          path,
          folders: [{ path: "/a", name: null, exists: true }],
          settings: null,
          raw: {},
        }),
      } as unknown as WorkspaceIpc;
      const settings = createSettingsStore({
        read: () => Promise.resolve({}),
        write: () => Promise.resolve(),
      });
      const workspace = createWorkspaceStore({ ipc, settings: () => settings });
      await workspace.openPath("/w.semola-workspace");
      const saving =
        act === "save"
          ? workspace.save()
          : act === "removeFolder"
            ? workspace.removeFolder("/a")
            : workspace.updateSetting("ui.colorScheme", "dark");
      await vi.waitFor(() => expect(saved).toEqual(["/w.semola-workspace"]));
      await workspace.openFolder();
      const now = workspace.state();
      end();
      expect(await saving).toBe("done");
      expect(workspace.state()).toEqual(now);
      expect(now).toMatchObject({ file: null, folders: [{ path: "/b" }], raw: {} });
      expect(settings.get("ui.colorScheme")).toBe("system");
    }
  });
});

describe("a workspace read too late", () => {
  it("leaves the folder opened in the meantime, with no error", async () => {
    let refuse = () => {};
    let slow = false;
    const ipc = {
      openFolder: async () => "/b",
      openWorkspace: (path: string) =>
        slow
          ? new Promise((resolve) => (refuse = () => resolve(null)))
          : Promise.resolve({ path, folders: [], settings: null, raw: {} }),
    } as unknown as WorkspaceIpc;
    const workspace = createWorkspaceStore({ ipc });
    await workspace.openPath("/w.semola-workspace");
    slow = true;
    const reloading = workspace.reloadIfOpen("/w.semola-workspace");
    await workspace.openFolder();
    refuse();
    await reloading;
    expect(workspace.state()).toMatchObject({ file: null, error: null, folders: [{ path: "/b" }] });
  });
});

describe("Save Workspace As", () => {
  it("keeps the name as the disk writes it, to know the file again", async () => {
    const [typed, onDisk] = ["/caff\u00e8.semola-workspace", "/caffe\u0300.semola-workspace"];
    let reads = 0;
    const ipc = {
      pickWorkspaceFile: async () => typed,
      saveWorkspace: async () => onDisk,
      openWorkspace: async (path: string) => {
        reads++;
        return { path, folders: [], settings: null, raw: {} };
      },
    } as unknown as WorkspaceIpc;
    const workspace = createWorkspaceStore({ ipc });
    await workspace.saveAs();
    expect(await workspace.reloadIfOpen(onDisk)).toBe(true);
    expect(reads).toBe(1);
  });
});

describe("a save that ends after Save Workspace As", () => {
  it("leaves the new file open", async () => {
    for (const fails of [false, true]) {
      let end: (error?: unknown) => void = () => {};
      const ipc = {
        pickWorkspaceFile: async () => "/w2.semola-workspace",
        saveWorkspace: (file: string) =>
          file.startsWith("/w2")
            ? Promise.resolve()
            : new Promise<void>((resolve, reject) => (end = (e) => (e ? reject(e) : resolve()))),
        openWorkspace: async (path: string) => ({ path, folders: [], settings: null, raw: {} }),
      } as unknown as WorkspaceIpc;
      const settings = createSettingsStore({
        read: () => Promise.resolve({}),
        write: () => Promise.resolve(),
      });
      const workspace = createWorkspaceStore({ ipc, settings: () => settings });
      await workspace.openPath("/w1.semola-workspace");
      const saving = workspace.updateSetting("ui.colorScheme", "dark");
      expect(await workspace.saveAs()).toBe("done");
      end(fails ? { code: "Io", message: "x" } : undefined);
      expect(await saving).toBe(fails ? "failed" : "done");
      expect(workspace.state().file).toBe("/w2.semola-workspace");
      expect(workspace.state().raw).toEqual({ settings: { "ui.colorScheme": "dark" } });
      expect(settings.get("ui.colorScheme")).toBe("dark");
    }
  });
});

describe("a missing folder of the last project", () => {
  function reopened() {
    const saved: unknown[] = [];
    let picked = "/usb/b";
    const ipc = {
      pickFolder: async () => picked,
      pickWorkspaceFile: async () => "/w.semola-workspace",
      saveWorkspace: async (_: string, json: { folders: { path: string }[] }) =>
        void saved.push(json.folders.map((folder) => folder.path)),
    } as unknown as WorkspaceIpc;
    const workspace = createWorkspaceStore({ ipc });
    workspace.applyStartup({ workspace: null, error: null, folders: ["/a"], missing: ["/usb/b"] });
    return { workspace, saved, pick: (path: string) => (picked = path) };
  }

  it("leaves with Save As, so that the next saves work", async () => {
    const { workspace, saved, pick } = reopened();
    const before = workspace.project();
    expect(await workspace.saveAs()).toBe("done");
    expect(workspace.state().folders.map((folder) => folder.path)).toEqual(["/a"]);
    pick("/c");
    expect(await workspace.addFolder()).toBe("done");
    expect(saved).toEqual([["/a"], ["/a", "/c"]]);
    expect(workspace.project()).toBe(before);
  });

  it("comes back when it is added again", async () => {
    const { workspace } = reopened();
    expect(await workspace.addFolder()).toBe("done");
    expect(workspace.state().folders).toEqual([
      { path: "/a", name: null, exists: true },
      { path: "/usb/b", name: null, exists: true },
    ]);
    expect(await workspace.addFolder()).toBe("exists");
  });
});

describe("a folder renamed on the disk", () => {
  function store(renamed: () => Promise<{ from: string; to: string }[]>) {
    const calls: string[] = [];
    const picks = ["/a", "/b"];
    const ipc = {
      pickFolder: async () => picks.shift() ?? null,
      openFolder: async () => "/other",
      pickWorkspaceFile: async () => "/w.semola-workspace",
      saveWorkspace: async (file: string) => (calls.push("save"), file),
      followRenamedFolders: () => (calls.push("follow"), renamed()),
    } as unknown as WorkspaceIpc;
    return { workspace: createWorkspaceStore({ ipc }), calls };
  }
  const paths = (workspace: ReturnType<typeof store>["workspace"]) =>
    workspace.state().folders.map((f) => f.path);

  it("takes its new name in its place, in the same project", async () => {
    const { workspace } = store(async () => [{ from: "/a", to: "/new" }]);
    await workspace.addFolder();
    await workspace.addFolder();
    const project = workspace.project();
    expect(await workspace.followRenamed()).toEqual([{ from: "/a", to: "/new" }]);
    expect(workspace.state().folders).toEqual([
      { path: "/new", name: null, exists: true },
      { path: "/b", name: null, exists: true },
    ]);
    expect(workspace.project()).toBe(project);
  });

  it("is not looked for in a workspace file, which is not written over", async () => {
    const { workspace, calls } = store(async () => [{ from: "/a", to: "/new" }]);
    await workspace.addFolder();
    await workspace.saveAs();
    expect(await workspace.followRenamed()).toEqual([]);
    expect(paths(workspace)).toEqual(["/a"]);
    expect(calls).toEqual(["save"]);
  });

  it("changes nothing when it fails, or by then there is a file or another project", async () => {
    const failed = store(failure as never);
    await failed.workspace.addFolder();
    expect(await failed.workspace.followRenamed()).toEqual([]);
    expect(failed.workspace.state().error).not.toBeNull();
    for (const meanwhile of ["openFolder", "saveAs"] as const) {
      let end: (renamed: { from: string; to: string }[]) => void = () => {};
      const late = store(() => new Promise((resolve) => (end = resolve)));
      await late.workspace.addFolder();
      const following = late.workspace.followRenamed();
      await late.workspace[meanwhile]();
      const now = paths(late.workspace);
      end(now.map((from) => ({ from, to: "/new" })));
      expect(await following).toEqual([]);
      expect(paths(late.workspace)).toEqual(now);
    }
  });
});
