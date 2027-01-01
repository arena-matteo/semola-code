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

/** A start does not wait longer than this for the last project: its drive may never answer. */
export const REOPEN_LIMIT = 2000;

const NOTHING: StartupWorkspace = { workspace: null, error: null, folders: [] };

/**
 * The command line's workspace file and folders (m1-explorer-multiroot, THINK decision 5), else the
 * last project (m1-layout-persistence), already made reachable by Rust; true when there was any.
 * After `limit` the start goes on without it (false, and `onslow` is told); it is shown when it
 * comes, unless the user opened something else: then Rust answers that there is nothing.
 */
export async function openStartupWorkspace(
  workspace: Pick<WorkspaceStore, "applyStartup">,
  get: () => Promise<StartupWorkspace> = getStartupWorkspace,
  onslow: () => void = () => {},
  limit = REOPEN_LIMIT,
): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const shown = get()
    .catch(() => NOTHING)
    .then((startup) => {
      clearTimeout(timer);
      workspace.applyStartup(startup);
      return startup.workspace !== null || startup.error !== null || startup.folders.length > 0;
    });
  const late = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => {
      onslow();
      resolve(false);
    }, limit);
  });
  return Promise.race([shown, late]);
}
