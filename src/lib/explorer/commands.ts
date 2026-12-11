// The explorer's own commands (m1-explorer-multiroot; declared by the feature since feature-views,
// THINK decision 2). The shell passes what they run: the tree's refresh and collapse.
import type { CommandHandlers } from "../commands/registry";

export interface ExplorerCommandActions {
  hasFolders(): boolean;
  refresh(): unknown;
  collapseAll(): unknown;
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
  };
}
