// The explorer tree (m1-explorer-multiroot, THINK decision 4): one node per root folder, each
// folder listed by Rust when first expanded (`list_dir`, folders first), flattened into the
// visible rows the view renders, plus the ARIA tree keyboard model and type-ahead. Pure data:
// the view decides what an "open" or "preview" action does.
import { get, writable, type Readable } from "svelte/store";
import { listDir as ipcListDir } from "../ipc/workspace";
import { describeIpcError } from "../ipc/app";
import type { DirEntry, Listing, WorkspaceFolder } from "../ipc/types";

export interface TreeNode {
  entry: DirEntry;
  /** Child paths once listed; null before. */
  children: string[] | null;
  expanded: boolean;
  loading: boolean;
  /** Why listing failed, translated; null otherwise. */
  error: string | null;
  skipped: number;
  /** A root folder that does not exist (workspace file pointing nowhere). */
  missing: boolean;
}

export interface TreeState {
  roots: string[];
  nodes: ReadonlyMap<string, TreeNode>;
  selected: string | null;
}

export type RowKind = "folder" | "file" | "link" | "other";

export interface Row {
  path: string;
  name: string;
  depth: number;
  kind: RowKind;
  isRoot: boolean;
  /** A folder, or a link to a folder inside the workspace: can be expanded. */
  expandable: boolean;
  expanded: boolean;
  loading: boolean;
  hidden: boolean;
  /** Can be opened in the editor (files and links to files inside the workspace). */
  openable: boolean;
  /** A link pointing outside the workspace folders, a broken link, or a missing root. */
  unreachable: boolean;
  error: string | null;
  /** Position among its siblings, for aria-posinset / aria-setsize. */
  index: number;
  siblings: number;
}

export type TreeAction = "open" | "preview" | "toggle" | null;

export interface ExplorerTree extends Readable<TreeState> {
  state(): TreeState;
  /** Follows the workspace's folders, keeping what was expanded under the roots that stay. */
  setRoots(folders: WorkspaceFolder[], name: (folder: WorkspaceFolder) => string): void;
  expand(path: string): Promise<void>;
  collapse(path: string): void;
  toggle(path: string): Promise<void>;
  /** Lists every expanded folder again (all, or those under `path`). */
  refresh(path?: string): Promise<void>;
  collapseAll(): void;
  select(path: string | null): void;
  rows(showHidden: boolean): Row[];
  /** Selects a path and expands its already-listed ancestors; no new listing. */
  reveal(path: string): boolean;
}

const isFolderEntry = (e: DirEntry) =>
  e.kind === "dir" || (e.kind === "symlink" && e.target === "dir");
const isOpenableEntry = (e: DirEntry) =>
  e.kind === "file" || (e.kind === "symlink" && e.target === "file");

/** Whether `path` is `folder` or inside it, with either separator. */
/** The last segment of a path (trailing separators ignored). */
export function baseName(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  return trimmed.slice(Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\")) + 1) || path;
}

/**
 * The workspace as the explorer view sees it (feature-views, THINK decision 3): declared here so
 * the explorer does not import the workspace feature; the shell passes the workspace store.
 */
export interface ExplorerWorkspace extends Readable<{
  file: string | null;
  folders: readonly unknown[];
  error: string | null;
  opening?: boolean;
}> {
  dismissError(): void;
}

export function isInside(path: string, folder: string): boolean {
  if (path === folder) return true;
  return path.startsWith(`${folder}/`) || path.startsWith(`${folder}\\`);
}

/** The file the Finder leaves in the folders it shows: nothing of the user's, never listed. */
const isLitter = (entry?: DirEntry) => entry?.kind === "file" && entry.name === ".DS_Store";

export function createExplorerTree(
  listDir: (path: string) => Promise<Listing> = ipcListDir,
): ExplorerTree {
  const store = writable<TreeState>({ roots: [], nodes: new Map(), selected: null });
  const current = () => get(store);

  function update(path: string, change: Partial<TreeNode>) {
    store.update((s) => {
      const node = s.nodes.get(path);
      if (!node) return s;
      const nodes = new Map(s.nodes);
      nodes.set(path, { ...node, ...change });
      return { ...s, nodes };
    });
  }

  /** Removes `path`'s descendants from the map. */
  function dropBelow(nodes: Map<string, TreeNode>, path: string) {
    const node = nodes.get(path);
    for (const child of node?.children ?? []) {
      dropBelow(nodes, child);
      nodes.delete(child);
    }
  }

  async function list(path: string): Promise<void> {
    update(path, { loading: true });
    let listing: Listing;
    try {
      listing = await listDir(path);
    } catch (e) {
      update(path, { loading: false, error: describeIpcError(e), children: [] });
      return;
    }
    store.update((s) => {
      const node = s.nodes.get(path);
      if (!node) return s; // removed meanwhile
      const nodes = new Map(s.nodes);
      const keep = new Map<string, TreeNode>();
      for (const child of node.children ?? []) {
        const old = nodes.get(child);
        if (old) keep.set(child, old);
      }
      dropBelow(nodes, path);
      for (const [child, old] of keep) {
        // Restore children that are still there, with what they had below them.
        if (listing.entries.some((e) => e.path === child)) restore(nodes, child, old, s.nodes);
      }
      const children = listing.entries.map((entry) => {
        const old = nodes.get(entry.path);
        nodes.set(entry.path, {
          entry,
          children: old?.children ?? null,
          expanded: old?.expanded ?? false,
          loading: false,
          error: old?.error ?? null,
          skipped: old?.skipped ?? 0,
          missing: false,
        });
        return entry.path;
      });
      nodes.set(path, { ...node, children, loading: false, error: null, skipped: listing.skipped });
      const selected = s.selected && nodes.has(s.selected) ? s.selected : null;
      return { ...s, nodes, selected };
    });
  }

  /** Puts back a node and everything below it from `from`. */
  function restore(
    nodes: Map<string, TreeNode>,
    path: string,
    node: TreeNode,
    from: ReadonlyMap<string, TreeNode>,
  ) {
    nodes.set(path, node);
    for (const child of node.children ?? []) {
      const below = from.get(child);
      if (below) restore(nodes, child, below, from);
    }
  }

  async function expand(path: string) {
    const node = current().nodes.get(path);
    if (!node || node.missing || !isFolderEntry(node.entry)) return;
    update(path, { expanded: true });
    if (node.children === null) await list(path);
  }

  function rowsOf(showHidden: boolean): Row[] {
    const s = current();
    const rows: Row[] = [];
    const visit = (
      path: string,
      depth: number,
      isRoot: boolean,
      index: number,
      siblings: number,
    ) => {
      const node = s.nodes.get(path);
      if (!node) return;
      const e = node.entry;
      const expandable = !node.missing && isFolderEntry(e);
      rows.push({
        path,
        name: e.name,
        depth,
        kind:
          isRoot || e.kind === "dir"
            ? "folder"
            : e.kind === "file"
              ? "file"
              : e.kind === "symlink"
                ? "link"
                : "other",
        isRoot,
        expandable,
        expanded: expandable && node.expanded,
        loading: node.loading,
        hidden: e.hidden,
        openable: isOpenableEntry(e),
        unreachable: node.missing || e.target === "outside" || e.target === "missing",
        error: node.error,
        index,
        siblings,
      });
      if (expandable && node.expanded && node.children) {
        const visible = node.children.filter(
          (c) => !isLitter(s.nodes.get(c)?.entry) && (showHidden || !s.nodes.get(c)?.entry.hidden),
        );
        visible.forEach((child, i) => visit(child, depth + 1, false, i + 1, visible.length));
      }
    };
    s.roots.forEach((root, i) => visit(root, 0, true, i + 1, s.roots.length));
    return rows;
  }

  return {
    subscribe: store.subscribe,
    state: current,

    setRoots(folders, name) {
      store.update((s) => {
        const nodes = new Map<string, TreeNode>();
        const roots: string[] = [];
        for (const folder of folders) {
          if (roots.includes(folder.path)) continue;
          roots.push(folder.path);
          const old = s.nodes.get(folder.path);
          const entry: DirEntry = {
            name: name(folder),
            path: folder.path,
            kind: "dir",
            target: null,
            hidden: false,
          };
          if (old && s.roots.includes(folder.path) && folder.exists) {
            // It may have been missing: a drive connected again.
            restore(nodes, folder.path, { ...old, entry, missing: false }, s.nodes);
          } else {
            nodes.set(folder.path, {
              entry,
              children: null,
              expanded: false,
              loading: false,
              error: null,
              skipped: 0,
              missing: !folder.exists,
            });
          }
        }
        const selected = s.selected && nodes.has(s.selected) ? s.selected : null;
        return { roots, nodes, selected };
      });
    },

    expand,

    collapse(path) {
      update(path, { expanded: false });
    },

    async toggle(path) {
      const node = current().nodes.get(path);
      if (!node) return;
      if (node.expanded) update(path, { expanded: false });
      else await expand(path);
    },

    async refresh(path) {
      const s = current();
      const targets = [...s.nodes.entries()]
        .filter(([p, n]) => n.children !== null && (path === undefined || isInside(p, path)))
        .map(([p]) => p);
      // Parents first, so a vanished folder is dropped before its children are listed.
      targets.sort((a, b) => a.length - b.length);
      for (const target of targets) {
        const node = current().nodes.get(target);
        if (node && node.children !== null) await list(target);
      }
    },

    collapseAll() {
      store.update((s) => {
        const nodes = new Map(s.nodes);
        for (const [p, n] of nodes) if (n.expanded) nodes.set(p, { ...n, expanded: false });
        return { ...s, nodes };
      });
    },

    select(path) {
      store.update((s) => ({ ...s, selected: path }));
    },

    rows: rowsOf,

    reveal(path) {
      const s = current();
      const root = s.roots.find((r) => isInside(path, r));
      if (!root) return false;
      const chain: string[] = [];
      let at = root;
      while (at !== path) {
        const children = s.nodes.get(at)?.children;
        const next = children?.find((c) => isInside(path, c));
        if (!next) return false; // not listed yet
        chain.push(at);
        at = next;
      }
      store.update((st) => {
        const nodes = new Map(st.nodes);
        for (const p of chain) nodes.set(p, { ...nodes.get(p)!, expanded: true });
        return { ...st, nodes, selected: path };
      });
      return true;
    },
  };
}

/**
 * The ARIA tree keyboard model: from the visible rows and the selected path, what a key does.
 * Up/Down/Home/End move; Right expands a folder or goes to its first child; Left collapses or
 * goes to the parent; Enter opens a file (kept) or toggles a folder; Space previews a file.
 */
export function treeKey(
  rows: readonly Row[],
  selected: string | null,
  key: string,
): { select: string | null; action: TreeAction; expand?: string; collapse?: string } | null {
  if (rows.length === 0) return null;
  const at = rows.findIndex((r) => r.path === selected);
  const row = at === -1 ? undefined : rows[at];
  const move = (i: number) => ({
    select: rows[Math.max(0, Math.min(rows.length - 1, i))]!.path,
    action: null,
  });
  switch (key) {
    case "ArrowDown":
      return move(at === -1 ? 0 : at + 1);
    case "ArrowUp":
      return move(at === -1 ? 0 : at - 1);
    case "Home":
      return move(0);
    case "End":
      return move(rows.length - 1);
  }
  if (!row) return key === "ArrowRight" || key === "ArrowLeft" ? move(0) : null;
  switch (key) {
    case "ArrowRight":
      if (!row.expandable) return null;
      if (!row.expanded) return { select: row.path, action: null, expand: row.path };
      return rows[at + 1]?.depth === row.depth + 1 ? move(at + 1) : null;
    case "ArrowLeft": {
      if (row.expanded) return { select: row.path, action: null, collapse: row.path };
      for (let i = at - 1; i >= 0; i--) if (rows[i]!.depth === row.depth - 1) return move(i);
      return null;
    }
    case "Enter":
      if (row.expandable) return { select: row.path, action: "toggle" };
      return row.openable && !row.unreachable ? { select: row.path, action: "open" } : null;
    case " ":
      if (row.expandable) return { select: row.path, action: "toggle" };
      return row.openable && !row.unreachable ? { select: row.path, action: "preview" } : null;
  }
  return null;
}

/**
 * Type-ahead: the next row (after the selected one, wrapping) whose name starts with `prefix`,
 * ignoring case; a prefix of one repeated letter cycles through the rows starting with it.
 */
export function typeAhead(
  rows: readonly Row[],
  selected: string | null,
  prefix: string,
): string | null {
  if (prefix === "" || rows.length === 0) return null;
  const wanted = prefix.toLowerCase();
  const repeated = [...wanted].every((c) => c === wanted[0]) ? wanted[0]! : null;
  const at = rows.findIndex((r) => r.path === selected);
  // A longer prefix may still match the selected row; a single key moves on.
  const start = wanted.length > 1 && repeated === null ? Math.max(at, 0) : at + 1;
  for (let k = 0; k < rows.length; k++) {
    const row = rows[(start + k) % rows.length]!;
    const name = row.name.toLowerCase();
    if (name.startsWith(wanted) || (repeated !== null && name.startsWith(repeated)))
      return row.path;
  }
  return null;
}

/** The app's explorer tree. */
export const explorer = createExplorerTree();
