// Watching for changes made outside the app (src-tauri/src/gateway/watch.rs, m1-file-watching):
// the front end says what to watch; Rust sends each debounced batch of changes as an event.
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { call } from "./call";
import type { Batch, WatchSummary } from "./types";

/** The event carrying a batch of changes. */
export const FILES_CHANGED = "files-changed";

/**
 * Watches these workspace folders (with their subfolders) and open files (alone), skipping
 * folders named in `exclude`; paths Rust does not allow are ignored and counted.
 */
export function setWatched(
  roots: string[],
  files: string[],
  exclude: string[],
): Promise<WatchSummary> {
  return call("set_watched", { roots, files, exclude });
}

/** Calls `handler` with each batch of changes. */
export function onFilesChanged(handler: (batch: Batch) => void): Promise<UnlistenFn> {
  return listen<Batch>(FILES_CHANGED, (event) => handler(event.payload));
}
