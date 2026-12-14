// The outline's tree as rows (m1-outline-json-xml, THINK decision 4): the nodes shown, given which
// are expanded, and the keyboard of an accessible tree (as the explorer's).
import type { OutlineNode } from "./nodes";

export interface Row {
  node: OutlineNode;
  depth: number;
  expandable: boolean;
  expanded: boolean;
  /** 1-based position among its siblings, and their number (aria-posinset, aria-setsize). */
  index: number;
  siblings: number;
}

/** The rows shown: a node's children follow it when it is expanded (or when all are open). */
export function flatten(
  nodes: readonly OutlineNode[],
  expanded: ReadonlySet<string>,
  allOpen = false,
): Row[] {
  const out: Row[] = [];
  const walk = (list: readonly OutlineNode[], depth: number) => {
    list.forEach((node, i) => {
      const expandable = node.children.length > 0;
      const open = expandable && (allOpen || expanded.has(node.id));
      out.push({ node, depth, expandable, expanded: open, index: i + 1, siblings: list.length });
      if (open) walk(node.children, depth + 1);
    });
  };
  walk(nodes, 0);
  return out;
}

/** The ids of the top level's expandable nodes: the outline opens with them expanded. */
export function topLevel(nodes: readonly OutlineNode[]): string[] {
  return nodes.filter((n) => n.children.length > 0).map((n) => n.id);
}

export type KeyResult = {
  select: string;
  expand?: string;
  collapse?: string;
  /** Select the node in the editor; `focus` moves the keyboard there too. */
  jump?: { focus: boolean };
};

/**
 * Up/Down/Home/End move; Right expands or goes to the first child; Left collapses or goes to the
 * parent; Enter selects the node in the editor and moves the focus there; Space selects it and
 * keeps the focus.
 */
export function outlineKey(
  rows: readonly Row[],
  selected: string | null,
  key: string,
): KeyResult | null {
  if (rows.length === 0) return null;
  const at = rows.findIndex((r) => r.node.id === selected);
  const row = at === -1 ? undefined : rows[at];
  const move = (i: number): KeyResult => ({
    select: rows[Math.max(0, Math.min(rows.length - 1, i))]!.node.id,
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
      if (!row.expanded) return { select: row.node.id, expand: row.node.id };
      return rows[at + 1]?.depth === row.depth + 1 ? move(at + 1) : null;
    case "ArrowLeft":
      if (row.expanded) return { select: row.node.id, collapse: row.node.id };
      for (let i = at - 1; i >= 0; i--) if (rows[i]!.depth === row.depth - 1) return move(i);
      return null;
    case "Enter":
      return { select: row.node.id, jump: { focus: true } };
    case " ":
      return { select: row.node.id, jump: { focus: false } };
  }
  return null;
}

/** The next row (after the selected one, wrapping) whose label starts with the typed text. */
export function typeAhead(
  rows: readonly Row[],
  selected: string | null,
  typed: string,
): string | null {
  const q = typed.toLowerCase();
  const at = rows.findIndex((r) => r.node.id === selected);
  for (let step = 1; step <= rows.length; step++) {
    const row = rows[(at + step + rows.length) % rows.length]!;
    if (row.node.label.toLowerCase().startsWith(q)) return row.node.id;
  }
  return null;
}
