// Files named on the command line (m1-large-file-mode, THINK decision 7): `semola-code <file>...`
// opens them at start, in order, after the workbench is shown.
import { getStartupFiles } from "../ipc/files";
import type { DocumentsStore } from "./documents";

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
