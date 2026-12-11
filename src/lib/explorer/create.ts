// New File / New Folder in the explorer (m1-explorer-create, THINK decision 3): the editable
// row's state and what happens around it. `start` picks the folder (the selected one, the
// selected file's folder, or the only workspace folder) and expands it; `submit` asks Rust to
// create the entry, then lists the folder again and selects the new entry. The view renders the
// row and turns names and errors into text with `describeName` and `describeCreateError`.
import { get, writable, type Readable } from "svelte/store";
import { t } from "../i18n";
import { describeIpcError, isIpcError } from "../ipc/app";
import type { Created, NameIssue, NameProblem, NewEntryKind } from "../ipc/types";
import { createEntry as ipcCreateEntry } from "../ipc/workspace";
import { checkName, currentNameOs, type NameOs } from "./names";
import type { ExplorerTree } from "./tree";
import { isInside } from "./tree";

/** The row being typed: in which folder, and what it creates. */
export interface CreationDraft {
  parent: string;
  kind: NewEntryKind;
}

export type SubmitResult = { created: Created } | { error: string };

export interface ExplorerCreation extends Readable<CreationDraft | null> {
  /** Opens the row; false when there is no folder to create in (nothing selected, several roots). */
  start(kind: NewEntryKind, target?: string): Promise<boolean>;
  cancel(): void;
  submit(name: string): Promise<SubmitResult>;
}

/** The folder of a path: everything before its last separator. */
function parentOf(path: string): string {
  const at = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return at > 0 ? path.slice(0, at) : path;
}

const ISSUES: readonly NameIssue[] = [
  "empty",
  "emptySegment",
  "dotSegment",
  "absolute",
  "control",
  "tooLong",
  "reserved",
  "trailingDotOrSpace",
  "invalidChar",
];

/** One problem of a name, as text. */
export function describeProblem(problem: NameProblem): string {
  return t(`explorer.name.${problem.issue}`, { segment: problem.segment });
}

/** What to show under the row while typing: an error (Enter refused) or warnings, or nothing. */
export function describeName(
  name: string,
  os: NameOs = currentNameOs(),
): { error: string | null; warnings: string[] } {
  if (name === "") return { error: null, warnings: [] };
  const result = checkName(name, os);
  if (result.error) return { error: describeProblem(result.error), warnings: [] };
  return {
    error: null,
    warnings: result.warnings.map((w) =>
      t("explorer.name.windowsOnly", { why: describeProblem(w) }),
    ),
  };
}

/** Rust's refusal as text: an existing path, a refused name, or the error as it is. */
export function describeCreateError(error: unknown, name: string): string {
  if (isIpcError(error)) {
    if (error.code === "Exists") return t("explorer.create.exists", { name });
    if (error.code === "InvalidName" && (ISSUES as readonly string[]).includes(error.message)) {
      return describeProblem({ issue: error.message as NameIssue, segment: error.path ?? name });
    }
  }
  return describeIpcError(error);
}

export function createExplorerCreation(
  tree: ExplorerTree,
  createEntry: (
    parent: string,
    name: string,
    kind: NewEntryKind,
  ) => Promise<Created> = ipcCreateEntry,
): ExplorerCreation {
  const store = writable<CreationDraft | null>(null);

  /** The folder to create in, for a target or the selection. */
  function folderFor(target: string | undefined): string | null {
    const s = tree.state();
    const path = target ?? s.selected;
    if (!path) return s.roots.length === 1 ? s.roots[0]! : null;
    const node = s.nodes.get(path);
    if (!node) return null;
    const entry = node.entry;
    const folder = entry.kind === "dir" || (entry.kind === "symlink" && entry.target === "dir");
    return folder ? path : parentOf(path);
  }

  /** Expands each folder between `parent` and `path` (both in the tree), then selects `path`. */
  async function revealCreated(parent: string, path: string) {
    for (let at = parent.length + 1; at < path.length; at++) {
      if (path[at] !== "/" && path[at] !== "\\") continue;
      const folder = path.slice(0, at);
      if (tree.state().nodes.has(folder)) await tree.expand(folder);
    }
    if (!tree.reveal(path)) tree.select(null);
  }

  return {
    subscribe: store.subscribe,

    async start(kind, target) {
      const parent = folderFor(target);
      if (!parent) return false;
      await tree.expand(parent);
      tree.select(parent);
      store.set({ parent, kind });
      return true;
    },

    cancel() {
      store.set(null);
    },

    async submit(name) {
      const draft = get(store);
      if (!draft) return { error: "" };
      const typed = describeName(name);
      if (name === "" || typed.error) return { error: typed.error ?? "" };
      let created: Created;
      try {
        created = await createEntry(draft.parent, name, draft.kind);
      } catch (e) {
        return { error: describeCreateError(e, name) };
      }
      store.set(null);
      await tree.refresh(draft.parent);
      if (isInside(created.path, draft.parent)) await revealCreated(draft.parent, created.path);
      return { created };
    },
  };
}
