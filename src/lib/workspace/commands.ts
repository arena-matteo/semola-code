// The workspace commands (m1-explorer-multiroot; declared by the feature since feature-views,
// THINK decision 2): open, add and remove a folder, open, save as and close the workspace. The shell
// passes what they run; Remove Folder picks the folder from the explorer's selection there.
import type { CommandHandlers } from "../commands/registry";

export interface WorkspaceCommandActions {
  state(): { folders: readonly unknown[]; file: string | null };
  openFolder(): unknown;
  closeAndOpenFolder(): unknown;
  addFolder(): unknown;
  removeFolder(): unknown;
  open(): unknown;
  saveAs(): unknown;
  close(): unknown;
}

export function workspaceCommands(act: WorkspaceCommandActions): CommandHandlers {
  const hasFolders = () => act.state().folders.length > 0;
  return {
    "workbench.action.files.openFolder": { run: () => act.openFolder() },
    "workbench.action.closeAndOpenFolder": { run: () => act.closeAndOpenFolder() },
    "workbench.action.addRootFolder": { run: () => act.addFolder() },
    "workbench.action.removeRootFolder": { run: () => act.removeFolder(), when: hasFolders },
    "workbench.action.openWorkspace": { run: () => act.open() },
    "workbench.action.saveWorkspaceAs": { run: () => act.saveAs(), when: hasFolders },
    "workbench.action.closeFolder": {
      run: () => act.close(),
      when: () => hasFolders() || act.state().file !== null,
    },
  };
}
