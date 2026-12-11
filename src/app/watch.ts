// The shell's side of file watching (m1-file-watching, THINK decision 3): Rust watches what the
// front end has open (the workspace folders and the open documents' files), without the folders
// named in files.watcherExclude; each batch of changes lists the explorer's changed folders
// again and goes to the other listeners (the documents, S4).
import { onFilesChanged as ipcOnFilesChanged, setWatched as ipcSetWatched } from "../lib/ipc/watch";
import type { Batch } from "../lib/ipc/types";
import type { DocumentsState } from "../lib/editor/documents";
import type { WorkspaceState } from "../lib/workspace/workspace";
import type { ExplorerTree } from "../lib/explorer/tree";
import type { Readable } from "svelte/store";

export const WATCH_EXCLUDE_SETTING = "files.watcherExclude";
export const DEFAULT_WATCH_EXCLUDE = [".git", "node_modules", "target"];

/** The setting's folder names: strings, trimmed, not empty; the default when it is not a list. */
export function watchExclude(value: unknown): string[] {
  if (!Array.isArray(value)) return [...DEFAULT_WATCH_EXCLUDE];
  const names = value
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.trim())
    .filter((v) => v !== "" && !/[\\/]/.test(v));
  return [...new Set(names)];
}

let exclude: string[] = [...DEFAULT_WATCH_EXCLUDE];
const excludeListeners = new Set<() => void>();

/** The setting's value (App.svelte, or the test's settings store). */
export function setWatchExclude(value: unknown): void {
  const next = watchExclude(value);
  if (next.join("\n") === exclude.join("\n")) return;
  exclude = next;
  excludeListeners.forEach((listener) => listener());
}

/** The folder of a path: everything before its last separator. */
export function folderOf(path: string): string {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return at > 0 ? path.slice(0, at) : path;
}

/** Lists again each listed folder of the tree that holds a changed path; all on a rescan. */
export async function refreshTree(tree: ExplorerTree, batch: Batch): Promise<void> {
  if (batch.rescan) {
    await tree.refresh();
    return;
  }
  const nodes = tree.state().nodes;
  const folders = new Set(batch.changes.map((c) => folderOf(c.path)));
  for (const folder of folders) {
    if (nodes.get(folder)?.children != null) await tree.refresh(folder);
  }
}

export interface WatchContext {
  workspace: Readable<WorkspaceState>;
  documents: Readable<DocumentsState>;
  tree: ExplorerTree;
  /** Other listeners of each batch (the documents). */
  onBatch?: (batch: Batch) => unknown;
}

/**
 * Keeps Rust's watched set equal to the open folders and files, sending it only when it
 * changes, and handles the batches. Returns the function that stops it.
 */
export function startWatchSync(
  ctx: WatchContext,
  setWatched: typeof ipcSetWatched = ipcSetWatched,
  onFilesChanged: typeof ipcOnFilesChanged = ipcOnFilesChanged,
): () => void {
  let roots: string[] = [];
  let files: string[] = [];
  let sent = "";
  function sync() {
    const key = JSON.stringify([roots, files, exclude]);
    if (key === sent) return;
    sent = key;
    setWatched(roots, files, exclude).catch(() => undefined);
  }
  const stopWorkspace = ctx.workspace.subscribe((state) => {
    roots = state.folders.filter((f) => f.exists).map((f) => f.path);
    sync();
  });
  const stopDocuments = ctx.documents.subscribe((state) => {
    const paths = state.tabs.flatMap((tab) => (tab.kind === "document" ? [tab.doc.path] : []));
    files = [...new Set(paths)].sort();
    sync();
  });
  excludeListeners.add(sync);
  let stopListening: (() => void) | null = null;
  let gone = false;
  onFilesChanged((batch) => {
    void refreshTree(ctx.tree, batch);
    ctx.onBatch?.(batch);
  })
    .then((unlisten) => (gone ? unlisten() : (stopListening = unlisten)))
    .catch(() => undefined);
  return () => {
    gone = true;
    stopListening?.();
    stopWorkspace();
    stopDocuments();
    excludeListeners.delete(sync);
  };
}
