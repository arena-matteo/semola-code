// Workspace folders and files (src-tauri/src/workspace.rs, m1-explorer-multiroot). Folders
// become reachable only through Rust: the folder dialog, a workspace file the user opened, or
// the command line.
import { call } from "./call";
import type {
  Created,
  Listing,
  NewEntryKind,
  RenamedFolder,
  StartupWorkspace,
  WorkspaceFile,
} from "./types";

/** One level of a workspace folder, folders first. */
export function listDir(path: string): Promise<Listing> {
  return call("list_dir", { path });
}

/**
 * Creates a file (empty) or folder named `name` in `parent`, a folder of the workspace; `x/y`
 * creates the missing folder `x` too. Never over an existing path: `Exists`; a refused name is
 * `InvalidName` with the `NameIssue` as the message (m1-explorer-create).
 */
export function createEntry(parent: string, name: string, kind: NewEntryKind): Promise<Created> {
  return call("create_entry", { parent, name, kind });
}

/** The folder dialog; the picked folder is now a workspace folder. Null when cancelled. */
export function pickFolder(title?: string): Promise<string | null> {
  return call("pick_folder", { title });
}

/** The folder dialog; the picked folder takes the place of the open project. Null when cancelled. */
export function openFolder(title?: string): Promise<string | null> {
  return call("open_folder", { title });
}

/** The Open (or Save) dialog for a `.semola-workspace` file. Null when cancelled. */
export function pickWorkspaceFile(options: {
  save: boolean;
  title?: string;
  filterName?: string;
  suggestedName?: string;
}): Promise<string | null> {
  return call("pick_workspace_file", options);
}

/**
 * Reads a workspace file; its folders replace the workspace folders. Null when another project was
 * opened in the meantime: that one stays.
 */
export function openWorkspace(
  path: string,
  source: "dialog" | "reload" = "dialog",
): Promise<WorkspaceFile | null> {
  return call("open_workspace", { path, source });
}

/**
 * Writes a workspace file (its folders must be open ones; written relative to the file). Returns its
 * path as the disk gives it.
 */
export function saveWorkspace(path: string, json: Record<string, unknown>): Promise<string> {
  return call("save_workspace", { path, json });
}

/** Removes a workspace folder; files opened from it stay reachable. */
export function removeRoot(path: string): Promise<boolean> {
  return call("remove_root", { path });
}

/** The workspace folders that only got another name on the disk: they are followed from now on. */
export function followRenamedFolders(): Promise<RenamedFolder[]> {
  return call("follow_renamed_folders");
}

/** No workspace folders any more. */
export function closeWorkspace(): Promise<void> {
  return call("close_workspace");
}

/** The workspace to show at start, once: the command line's, else the last project. */
export function getStartupWorkspace(): Promise<StartupWorkspace> {
  return call("get_startup_workspace");
}

/** A workspace as its remembered state is found: its file, else its folders in any order. */
export interface WorkspaceKey {
  file: string | null;
  folders: string[];
}

/** What is remembered of a workspace, by section; empty when there is nothing usable. An error when
 * it is there and cannot be read now. */
export function readWorkspaceState(key: WorkspaceKey): Promise<Record<string, unknown>> {
  return call("read_workspace_state", { file: key.file, folders: key.folders });
}

/** Writes one section of what is remembered of a workspace; the others stay. */
export function writeWorkspaceState(
  key: WorkspaceKey,
  section: "layout",
  json: Record<string, unknown>,
): Promise<void> {
  return call("write_workspace_state", { file: key.file, folders: key.folders, section, json });
}
