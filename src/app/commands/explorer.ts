// The explorer and the workspace folders (m1-explorer-multiroot, THINK decisions 3-4).
import { t } from "../../lib/i18n";
import { isInside } from "../../lib/explorer/tree";
import type { Handlers, WorkbenchContext } from "./context";

export type ExplorerAction =
  "addFolder" | "openWorkspace" | "saveWorkspaceAs" | "refresh" | "collapseAll" | "removeFolder";

export function createExplorerActions(ctx: WorkbenchContext) {
  const { documents, workspace, tree } = ctx;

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

  async function explorerCommand(id: ExplorerAction, path?: string) {
    switch (id) {
      case "addFolder":
        await workspace.addFolder();
        break;
      case "openWorkspace":
        await workspace.open();
        break;
      case "saveWorkspaceAs":
        await workspace.saveAs();
        break;
      case "refresh":
        await tree.refresh(path);
        break;
      case "collapseAll":
        tree.collapseAll();
        break;
      case "removeFolder": {
        const root = path ?? selectedRoot();
        if (root) await workspace.removeFolder(root);
        else ctx.say(t("message.removeFolderSelect"), true);
        break;
      }
    }
  }

  return { openFromExplorer, explorerCommand };
}

export function explorerCommands(
  ctx: WorkbenchContext,
  explorer: ReturnType<typeof createExplorerActions>,
): Handlers {
  const workspace = ctx.workspace;
  const hasFolders = () => workspace.state().folders.length > 0;
  return {
    "workbench.action.addRootFolder": { run: () => explorer.explorerCommand("addFolder") },
    "workbench.action.removeRootFolder": {
      run: () => explorer.explorerCommand("removeFolder"),
      when: hasFolders,
    },
    "workbench.action.openWorkspace": { run: () => explorer.explorerCommand("openWorkspace") },
    "workbench.action.saveWorkspaceAs": {
      run: () => explorer.explorerCommand("saveWorkspaceAs"),
      when: hasFolders,
    },
    "workbench.action.closeFolder": {
      run: () => workspace.close(),
      when: () => hasFolders() || workspace.state().file !== null,
    },
    "workbench.files.action.refreshFilesExplorer": {
      run: () => explorer.explorerCommand("refresh"),
      when: hasFolders,
    },
    "workbench.files.action.collapseExplorerFolders": {
      run: () => explorer.explorerCommand("collapseAll"),
      when: hasFolders,
    },
  };
}
