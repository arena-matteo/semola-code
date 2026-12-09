// Workspace folders and files (src-tauri/src/workspace.rs, m1-explorer-multiroot). Folders
// become reachable only through Rust: the folder dialog, a workspace file the user opened, or
// the command line.
import { invoke } from "@tauri-apps/api/core";
import type { Listing, StartupWorkspace, WorkspaceFile } from "./types";

/** One level of a workspace folder, folders first. */
export function listDir(path: string): Promise<Listing> {
  return invoke<Listing>("list_dir", { path });
}

/** The folder dialog; the picked folder is now a workspace folder. Null when cancelled. */
export function pickFolder(title?: string): Promise<string | null> {
  return invoke<string | null>("pick_folder", { title });
}

/** The Open (or Save) dialog for a `.semola-workspace` file. Null when cancelled. */
export function pickWorkspaceFile(options: {
  save: boolean;
  title?: string;
  filterName?: string;
  suggestedName?: string;
}): Promise<string | null> {
  return invoke<string | null>("pick_workspace_file", options);
}

/** Reads a workspace file; its folders replace the workspace folders. */
export function openWorkspace(
  path: string,
  source: "dialog" | "reload" = "dialog",
): Promise<WorkspaceFile> {
  return invoke<WorkspaceFile>("open_workspace", { path, source });
}

/** Writes a workspace file (its folders must be open ones; written relative to the file). */
export function saveWorkspace(path: string, json: Record<string, unknown>): Promise<void> {
  return invoke<void>("save_workspace", { path, json });
}

/** Removes a workspace folder; files opened from it stay reachable. */
export function removeRoot(path: string): Promise<boolean> {
  return invoke<boolean>("remove_root", { path });
}

/** No workspace folders any more. */
export function closeWorkspace(): Promise<void> {
  return invoke<void>("close_workspace");
}

/** The command line's workspace file and folders, once. */
export function getStartupWorkspace(): Promise<StartupWorkspace> {
  return invoke<StartupWorkspace>("get_startup_workspace");
}
