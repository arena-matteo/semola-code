// Files named on the command line (m1-large-file-mode, THINK decision 7): `semola-code <file>...`
// opens them at start, in order, after the workbench is shown. In the shell since A4: it brings
// the editor's documents and the workspace together at start, so neither imports the other.
import { getStartupFiles } from "../lib/ipc/files";
import { getStartupWorkspace } from "../lib/ipc/workspace";
import type { StartupWorkspace } from "../lib/ipc/types";
import type { WorkspaceStore } from "../lib/workspace/workspace";
import type { DocumentsStore } from "../lib/editor/documents";

/** Opens the files Rust collected from the command line; nothing when there are none. */
export async function openStartupFiles(
  documents: Pick<DocumentsStore, "openPath">,
  files: () => Promise<string[]> = getStartupFiles,
): Promise<number> {
  let paths: string[];
  try {
    paths = await files();
  } catch {
    return 0;
  }
  for (const path of paths) await documents.openPath(path);
  return paths.length;
}

/**
 * The command line's workspace file and folders (m1-explorer-multiroot, THINK decision 5),
 * already made reachable by Rust; true when there was any.
 */
export async function openStartupWorkspace(
  workspace: Pick<WorkspaceStore, "applyStartup">,
  get: () => Promise<StartupWorkspace> = getStartupWorkspace,
): Promise<boolean> {
  let startup: StartupWorkspace;
  try {
    startup = await get();
  } catch {
    return false;
  }
  workspace.applyStartup(startup);
  return startup.workspace !== null || startup.error !== null || startup.folders.length > 0;
}
