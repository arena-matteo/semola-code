// The explorer and the workspace folders (m1-explorer-multiroot, THINK decisions 3-4): the
// shell's glue between the documents, the editor, the tree and the workspace. The commands
// themselves are declared by the explorer and workspace features (feature-views).
import { t } from "../../lib/i18n";
import { isInside } from "../../lib/explorer/tree";
import { createExplorerCreation } from "../../lib/explorer/create";
import { explorerCommands } from "../../lib/explorer/commands";
import type { WorkspaceOutcome } from "../../lib/workspace/workspace";
import { workspaceCommands } from "../../lib/workspace/commands";
import type { Handlers, WorkbenchContext } from "./context";

export type ExplorerAction =
  | "openFolder"
  | "closeAndOpenFolder"
  | "addFolder"
  | "openWorkspace"
  | "saveWorkspaceAs"
  | "refresh"
  | "collapseAll"
  | "removeFolder"
  | "newFile"
  | "newFolder";

/** `showExplorer` brings the explorer into view (New File from the palette, m1-explorer-create). */
export function createExplorerActions(ctx: WorkbenchContext, showExplorer: () => void = () => {}) {
  const { documents, workspace, tree } = ctx;
  const creation = createExplorerCreation(tree);

  /** Opens a file from the explorer: a preview stays in the tree, a kept file goes to the editor. */
  async function openFromExplorer(path: string, preview: boolean) {
    const outcome = await documents.openPath(path, { preview });
    const doc = documents.current();
    if (!preview && doc?.path === path && doc.preview) documents.pin(doc.id);
    ctx.log("explorer.open", { preview, outcome });
    if (!preview) ctx.editor()?.focus();
  }

  /** The workspace folder holding the explorer's selection, or the only one. */
  function selectedRoot(): string | null {
    const selected = tree.state().selected;
    const roots = tree.state().roots;
    if (selected) return roots.find((root) => isInside(selected, root)) ?? null;
    return roots.length === 1 ? roots[0]! : null;
  }

  /**
   * Lists the folders again, and gives a workspace folder renamed on the disk its new name. Neither
   * waits for the other: one folder may be on a drive that does not answer.
   */
  async function refresh(path?: string) {
    const expanded = new Set(
      [...tree.state().nodes].filter(([, node]) => node.expanded).map(([open]) => open),
    );
    const listing = tree.refresh(path);
    const renamed = await workspace.followRenamed();
    for (const { from, to } of renamed) if (expanded.has(from)) await tree.expand(to);
    await listing;
  }

  /** The Explorer shows why, and may not be on the screen. */
  function told(outcome: WorkspaceOutcome) {
    const { error } = workspace.state();
    if (outcome === "failed" && error) ctx.say(error, true);
  }

  async function explorerCommand(id: ExplorerAction, path?: string) {
    switch (id) {
      case "openFolder":
        told(await workspace.openFolder());
        break;
      case "closeAndOpenFolder":
        told(await workspace.closeAndOpenFolder());
        break;
      case "addFolder":
        told(await workspace.addFolder());
        break;
      case "openWorkspace":
        told(await workspace.open());
        break;
      case "saveWorkspaceAs":
        told(await workspace.saveAs());
        break;
      case "refresh":
        await refresh(path);
        break;
      case "collapseAll":
        tree.collapseAll();
        break;
      case "removeFolder": {
        const root = path ?? selectedRoot();
        if (root) told(await workspace.removeFolder(root));
        else ctx.say(t("message.removeFolderSelect"), true);
        break;
      }
      case "newFile":
      case "newFolder": {
        showExplorer();
        const started = await creation.start(id === "newFile" ? "file" : "folder", path);
        if (!started) ctx.say(t("explorer.create.selectFolder"), true);
        break;
      }
    }
  }

  return { openFromExplorer, explorerCommand, creation };
}

/** The explorer's and the workspace's commands, run through the explorer actions. */
export function explorerAndWorkspaceCommands(
  ctx: WorkbenchContext,
  explorer: ReturnType<typeof createExplorerActions>,
): Handlers[] {
  const workspace = ctx.workspace;
  const hasFolders = () => workspace.state().folders.length > 0;
  return [
    workspaceCommands({
      state: () => workspace.state(),
      openFolder: () => explorer.explorerCommand("openFolder"),
      closeAndOpenFolder: () => explorer.explorerCommand("closeAndOpenFolder"),
      addFolder: () => explorer.explorerCommand("addFolder"),
      removeFolder: () => explorer.explorerCommand("removeFolder"),
      open: () => explorer.explorerCommand("openWorkspace"),
      saveAs: () => explorer.explorerCommand("saveWorkspaceAs"),
      close: () => workspace.close(),
    }),
    explorerCommands({
      hasFolders,
      refresh: () => explorer.explorerCommand("refresh"),
      collapseAll: () => explorer.explorerCommand("collapseAll"),
      newEntry: (kind) => explorer.explorerCommand(kind === "file" ? "newFile" : "newFolder"),
    }),
  ];
}
