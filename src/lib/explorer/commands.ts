// The explorer's own commands (m1-explorer-multiroot; declared by the feature since feature-views,
// THINK decision 2). The shell passes what they run: the tree's refresh and collapse, and New
// File / New Folder (m1-explorer-create).
import type { CommandHandlers } from "../commands/registry";

export interface ExplorerCommandActions {
  hasFolders(): boolean;
  refresh(): unknown;
  collapseAll(): unknown;
  newEntry(kind: "file" | "folder"): unknown;
}

export function explorerCommands(act: ExplorerCommandActions): CommandHandlers {
  return {
    "workbench.files.action.refreshFilesExplorer": {
      run: () => act.refresh(),
      when: act.hasFolders,
    },
    "workbench.files.action.collapseExplorerFolders": {
      run: () => act.collapseAll(),
      when: act.hasFolders,
    },
    "explorer.newFile": { run: () => act.newEntry("file"), when: act.hasFolders },
    "explorer.newFolder": { run: () => act.newEntry("folder"), when: act.hasFolders },
  };
}
