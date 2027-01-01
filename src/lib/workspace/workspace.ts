// The workspace (m1-explorer-multiroot, THINK decision 3): its folders, the `.semola-workspace`
// file it was opened from or saved to (null for an untitled workspace), and the file's
// `settings`, which become the settings store's workspace layer. Rust decides which folders are
// reachable; this store only follows what it answered.
import { get, writable, type Readable } from "svelte/store";
import * as ipc from "../ipc/workspace";
import { describeIpcError, isIpcError } from "../ipc/app";
import type { RenamedFolder, StartupWorkspace, WorkspaceFile, WorkspaceFolder } from "../ipc/types";
import { t } from "../i18n";
import type { SettingsStore } from "../settings/store";
import { activeSettingsStore } from "../settings/app";

export const WORKSPACE_EXTENSION = ".semola-workspace";
export const DEFAULT_WORKSPACE_NAME = `workspace${WORKSPACE_EXTENSION}`;

export interface WorkspaceState {
  /** The workspace file, or null for an untitled workspace. */
  file: string | null;
  folders: WorkspaceFolder[];
  /** The file's whole object: keys this app does not use are written back as they were. */
  raw: Record<string, unknown>;
  /** The last failure, already translated; null after a success. */
  error: string | null;
  /** The last project is still being looked for, on a drive that is slow to answer. */
  opening?: boolean;
}

export type WorkspaceOutcome = "done" | "cancelled" | "exists" | "failed";

export type WorkspaceIpc = typeof ipc;

export interface WorkspaceStore extends Readable<WorkspaceState> {
  state(): WorkspaceState;
  /**
   * Which project is open: the number stays when folders are added or removed and with Save As, and
   * changes when another one is opened or it is closed. Already new when the subscribers are told.
   */
  project(): number;
  /** Says that the last project is still being looked for, until `applyStartup`. */
  showOpening(): void;
  /** Add Folder to Workspace…: the folder dialog; saved at once when there is a file. */
  addFolder(): Promise<WorkspaceOutcome>;
  /** Open Folder…: the folder dialog, then that folder in the place of the open project. */
  openFolder(): Promise<WorkspaceOutcome>;
  /** Close Folder and Open Another…: when the dialog is cancelled, nothing is open. */
  closeAndOpenFolder(): Promise<WorkspaceOutcome>;
  /** Remove Folder from Workspace; saved at once when there is a file. */
  removeFolder(path: string): Promise<WorkspaceOutcome>;
  /**
   * Shows the folders renamed on the disk under their new name, and says which. Not those of a
   * workspace file, which is not written over by itself.
   */
  followRenamed(): Promise<readonly RenamedFolder[]>;
  /** Open Workspace…: the open dialog, then the file's folders and settings. */
  open(): Promise<WorkspaceOutcome>;
  /** Opens a workspace file already reachable (picked, or the current one again). */
  openPath(path: string, source?: "dialog" | "reload"): Promise<WorkspaceOutcome>;
  /** Save Workspace As…: the save dialog, then the file. */
  saveAs(): Promise<WorkspaceOutcome>;
  /** Writes the current file again; "cancelled" when the workspace is untitled. */
  save(): Promise<WorkspaceOutcome>;
  /** Close Workspace: no folders, no file, no workspace settings. */
  close(): Promise<WorkspaceOutcome>;
  /**
   * Sets one key of the workspace file's `settings` (undefined removes it) and saves the file;
   * "cancelled" when the workspace is untitled (no workspace layer to write).
   */
  updateSetting(key: string, value: unknown): Promise<WorkspaceOutcome>;
  /** After the workspace file was saved in the editor: read it again. False for other files. */
  reloadIfOpen(path: string): Promise<boolean>;
  /** The workspace of the start (already reachable in Rust): the command line's, or the last. */
  applyStartup(startup: StartupWorkspace): void;
  /**
   * The object written to the workspace file. Missing folders are kept when writing the file
   * they came from (Rust writes them back as they were); a new file gets only existing ones.
   */
  serialize(includeMissing?: boolean): Record<string, unknown>;
  /** A folder's label: its name in the file, else the folder's own name. */
  folderName(folder: WorkspaceFolder): string;
  /** Forgets the last error. */
  dismissError(): void;
}

const EMPTY: WorkspaceState = { file: null, folders: [], raw: {}, error: null };

/** The last part of a path, `/` or `\` separated. */
export function lastSegment(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1) || path;
}

export function isWorkspaceFile(path: string): boolean {
  return path.toLowerCase().endsWith(WORKSPACE_EXTENSION);
}

const samePath = (a: string, b: string) => a === b;

export function createWorkspaceStore(
  options: {
    ipc?: WorkspaceIpc;
    /** The settings store whose workspace layer follows the file's settings. */
    settings?: () => SettingsStore | null;
  } = {},
): WorkspaceStore {
  const io = options.ipc ?? ipc;
  const settings = options.settings ?? (() => null);
  const store = writable<WorkspaceState>({ ...EMPTY });
  const current = () => get(store);
  let project = 0;
  /** The open file as the user wrote it was refused, until it is read or written again. */
  let refused: { file: string; error: string } | null = null;
  /** How many times a file was applied: what was there before is not to be put back after it. */
  let applied = 0;
  /** The files being read, which may not be what is open. */
  const reading: string[] = [];
  const isOpen = () => current().file !== null || current().folders.length > 0;

  function fail(error: unknown): WorkspaceOutcome {
    store.update((s) => ({ ...s, error: describeIpcError(error) }));
    return "failed";
  }

  function applySettings(value: unknown) {
    settings()?.setLayer("workspace", value ?? undefined);
  }

  function apply(file: WorkspaceFile) {
    if (file.path !== current().file) project++;
    applied++;
    refused = null;
    store.set({
      file: file.path,
      folders: file.folders,
      raw: file.raw ?? {},
      error: null,
    });
    applySettings(file.settings);
  }

  /**
   * True, with the message shown, when the open file was written by hand and is being read, or could
   * not be applied: saving what is open would delete what the user wrote.
   */
  function unread(): boolean {
    const { file } = current();
    if (file === null) return false;
    const known = refused?.file === file ? refused.error : null;
    if (known === null && !reading.includes(file)) return false;
    const error = known ?? t("workspace.error.changed", { path: file });
    store.update((s) => ({ ...s, error }));
    return true;
  }

  function serialize(includeMissing = true): Record<string, unknown> {
    const s = current();
    return {
      ...s.raw,
      folders: s.folders
        .filter((f) => f.exists || includeMissing)
        .map((f) => (f.name ? { path: f.path, name: f.name } : { path: f.path })),
    };
  }

  /** `chosen`: in the dialog, where the user confirms to replace a file. */
  async function saveTo(file: string, chosen = false): Promise<WorkspaceOutcome> {
    const before = current().file;
    const same = file === before;
    if (!chosen && unread()) return "failed";
    const saved = project;
    let written: string;
    try {
      written = await io.saveWorkspace(file, serialize(same));
    } catch (e) {
      // Rust does not write over an edit that was not read (m1-page-limits).
      if (!isIpcError(e) || e.code !== "Exists") return fail(e);
      const error = t("workspace.error.changed", { path: file });
      store.update((s) => ({ ...s, error }));
      return "failed";
    }
    if (refused?.file === file) refused = null;
    // Meanwhile another project was opened, or this one was saved elsewhere: the file is written,
    // and is not the open one.
    if (project !== saved || current().file !== before) return "done";
    // A new file has only the folders that exist: the others leave the workspace with it, or the
    // next save would name folders that the file does not know.
    store.update((s) => ({
      ...s,
      file: (!same && written) || file,
      folders: same ? s.folders : s.folders.filter((folder) => folder.exists),
      error: null,
    }));
    return "done";
  }

  async function openPath(
    path: string,
    source: "dialog" | "reload" = "dialog",
  ): Promise<WorkspaceOutcome> {
    const again = path === current().file;
    if (again) reading.push(path);
    try {
      const opened = await io.openWorkspace(path, source);
      if (opened === null) return "cancelled";
      apply(opened);
      return "done";
    } catch (e) {
      // Rust opens only the folders listed when the user chose the file (m1-page-limits).
      if (source !== "reload") return fail(e);
      const error =
        isIpcError(e) && e.code === "OutOfScope" && e.path
          ? t("workspace.error.newFolder", { path: e.path })
          : describeIpcError(e);
      refused = { file: path, error };
      store.update((s) => ({ ...s, error }));
      return "failed";
    } finally {
      if (again) reading.splice(reading.indexOf(path), 1);
    }
  }

  async function openFolder(): Promise<WorkspaceOutcome> {
    let path: string | null;
    try {
      path = await io.openFolder(t("workspace.dialog.openFolder"));
    } catch (e) {
      return fail(e);
    }
    if (path === null) return "cancelled";
    project++;
    store.set({ ...EMPTY, folders: [{ path, name: null, exists: true }] });
    applySettings(undefined);
    return "done";
  }

  async function close(): Promise<WorkspaceOutcome> {
    try {
      await io.closeWorkspace();
    } catch (e) {
      return fail(e);
    }
    project++;
    store.set({ ...EMPTY });
    applySettings(undefined);
    return "done";
  }

  return {
    subscribe: store.subscribe,
    state: current,
    project: () => project,
    showOpening: () => store.update((s) => ({ ...s, opening: true })),
    serialize,
    folderName: (folder) => folder.name ?? lastSegment(folder.path),
    dismissError: () => store.update((s) => ({ ...s, error: null })),

    async addFolder() {
      if (unread()) return "failed";
      let path: string | null;
      try {
        path = await io.pickFolder(t("workspace.dialog.addFolder"));
      } catch (e) {
        return fail(e);
      }
      if (path === null) return "cancelled";
      // The file may have been edited while the dialog was open.
      if (unread()) return "failed";
      const known = current().folders.find((f) => samePath(f.path, path));
      if (known?.exists) return "exists";
      if (known) {
        // It was missing (a drive connected again): the dialog has just found it.
        store.update((s) => ({
          ...s,
          folders: s.folders.map((f) => (f === known ? { ...f, exists: true } : f)),
          error: null,
        }));
        // Saved also when the file lists it already: so Rust knows that the user chose it.
        const file = current().file;
        if (!file) return "done";
        const was = applied;
        const outcome = await saveTo(file);
        // Not saved: still missing, or to choose it again would do nothing.
        if (outcome === "failed" && current().file === file && applied === was) {
          store.update((s) => ({
            ...s,
            folders: s.folders.map((f) => (samePath(f.path, path) ? { ...f, exists: false } : f)),
          }));
        }
        return outcome;
      }
      if (!isOpen()) project++;
      store.update((s) => ({
        ...s,
        folders: [...s.folders, { path, name: null, exists: true }],
        error: null,
      }));
      const file = current().file;
      return file ? saveTo(file) : "done";
    },

    async removeFolder(path) {
      if (unread()) return "failed";
      if (!current().folders.some((f) => samePath(f.path, path))) return "cancelled";
      const from = project;
      try {
        await io.removeRoot(path);
      } catch (e) {
        return fail(e);
      }
      if (project !== from) return "done";
      const { file: named, folders } = current();
      // The last folder of an untitled project: as when it is closed.
      if (named === null && folders.every((f) => samePath(f.path, path))) project++;
      store.update((s) => ({ ...s, folders: s.folders.filter((f) => !samePath(f.path, path)) }));
      const file = current().file;
      return file ? saveTo(file) : "done";
    },

    async followRenamed() {
      if (current().file !== null || current().folders.length === 0) return [];
      const from = project;
      let renamed: RenamedFolder[];
      try {
        renamed = await io.followRenamedFolders();
      } catch (e) {
        fail(e);
        return [];
      }
      if (project !== from || current().file !== null || renamed.length === 0) return [];
      const names = new Map(renamed.map((r) => [r.from, r.to]));
      store.update((s) => ({
        ...s,
        folders: s.folders.map((f) => {
          const path = names.get(f.path);
          return path === undefined ? f : { ...f, path, exists: true };
        }),
      }));
      return renamed;
    },

    async open() {
      let path: string | null;
      try {
        path = await io.pickWorkspaceFile({
          save: false,
          title: t("workspace.dialog.open"),
          filterName: t("workspace.dialog.filter"),
        });
      } catch (e) {
        return fail(e);
      }
      return path === null ? "cancelled" : openPath(path);
    },

    openPath,

    async saveAs() {
      let path: string | null;
      try {
        path = await io.pickWorkspaceFile({
          save: true,
          title: t("workspace.dialog.saveAs"),
          filterName: t("workspace.dialog.filter"),
          suggestedName: current().file ? lastSegment(current().file!) : DEFAULT_WORKSPACE_NAME,
        });
      } catch (e) {
        return fail(e);
      }
      return path === null ? "cancelled" : saveTo(path, true);
    },

    async save() {
      if (unread()) return "failed";
      const file = current().file;
      return file ? saveTo(file) : "cancelled";
    },

    async updateSetting(key, value) {
      if (unread()) return "failed";
      const file = current().file;
      if (!file) return "cancelled";
      const before = current().raw;
      const old = before.settings;
      const next: Record<string, unknown> =
        typeof old === "object" && old !== null && !Array.isArray(old)
          ? { ...(old as Record<string, unknown>) }
          : {};
      if (value === undefined) delete next[key];
      else next[key] = value;
      const raw = { ...before, settings: next };
      store.update((s) => ({ ...s, raw }));
      const was = applied;
      const changed = project;
      const outcome = await saveTo(file);
      if (project !== changed) return outcome;
      // Read again meanwhile: what is open is what the file holds.
      if (applied !== was) return outcome;
      // Saved elsewhere meanwhile: that file has the setting, whatever happened to this one.
      if (outcome === "done" || current().file !== file) applySettings(next);
      else store.update((s) => (s.raw === raw ? { ...s, raw: before } : s));
      return outcome;
    },

    openFolder,

    async closeAndOpenFolder() {
      if (isOpen()) {
        const closed = await close();
        if (closed !== "done") return closed;
      }
      return openFolder();
    },

    close,

    async reloadIfOpen(path) {
      const file = current().file;
      if (!file || !samePath(file, path)) return false;
      await openPath(file, "reload");
      return true;
    },

    applyStartup(startup) {
      if (current().opening) store.update((s) => ({ ...s, opening: false }));
      if (startup.workspace) apply(startup.workspace);
      else if (startup.error) fail(startup.error);
      const known = new Set(current().folders.map((f) => f.path));
      const folders = [
        ...startup.folders.map((path) => ({ path, name: null, exists: true })),
        ...(startup.missing ?? []).map((path) => ({ path, name: null, exists: false })),
      ];
      const added = folders.filter((folder) => !known.has(folder.path));
      if (added.length > 0) {
        if (!isOpen()) project++;
        store.update((s) => ({ ...s, folders: [...s.folders, ...added] }));
      }
    },
  };
}

/** The app's workspace, with the active settings store. */
export const workspace = createWorkspaceStore({ settings: activeSettingsStore });
