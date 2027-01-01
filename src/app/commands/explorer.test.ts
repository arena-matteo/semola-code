import { describe, expect, it, vi } from "vitest";
import type { WorkbenchContext } from "./context";
import { createExplorerActions } from "./explorer";

describe("workspace commands", () => {
  it("say why they failed: the Explorer, which shows it, may not be on the screen", async () => {
    let error: string | null = null;
    const failing = () => {
      error = "no";
      return Promise.resolve("failed");
    };
    const workspace = {
      state: () => ({ error, folders: [] }),
      openFolder: failing,
      closeAndOpenFolder: failing,
      addFolder: failing,
      removeFolder: failing,
      open: failing,
      saveAs: () => Promise.resolve("cancelled"),
    };
    const say = vi.fn();
    const ctx = { workspace, say, documents: {}, tree: {} } as unknown as WorkbenchContext;
    const { explorerCommand } = createExplorerActions(ctx);
    await explorerCommand("openFolder");
    await explorerCommand("closeAndOpenFolder");
    await explorerCommand("addFolder");
    await explorerCommand("removeFolder", "/a");
    await explorerCommand("openWorkspace");
    expect(say.mock.calls).toEqual(Array(5).fill(["no", true]));
    await explorerCommand("saveWorkspaceAs");
    expect(say).toHaveBeenCalledTimes(5);
  });
});
