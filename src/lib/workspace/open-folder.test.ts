// Open Folder… and Close Folder and Open Another… (m1-layout-persistence, THINK decisions 14, 15).
import { describe, expect, it } from "vitest";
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
