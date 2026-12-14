// The outline's model (m1-outline-json-xml, THINK decision 2): a tree of nodes with their offsets
// in the document, built by one builder per family of languages. The family comes from the
// registry's CodeMirror mode, so every language of a family gets it (XML: SVG, plist, XSLT…).
// No DOM and no editor: the shell passes the text and, for the tree families, the editor's syntax
// tree.
import type { LanguageInfo } from "../languages/detect";
import { buildTreeOutline, type SyntaxTreeLike } from "./tree-builders";
import { buildLineOutline } from "./line-builders";
import { Budget, type OutlineFamily, type OutlineNode } from "./nodes";

export {
  Budget,
  Ids,
  shorten,
  type OutlineFamily,
  type OutlineKind,
  type OutlineNode,
} from "./nodes";

export const TREE_FAMILIES: ReadonlySet<OutlineFamily> = new Set([
  "json",
  "xml",
  "html",
  "yaml",
  "markdown",
]);

/** At most this many nodes; past it the outline is cut and says so. */
export const MAX_NODES = 20000;

/** The family of a language, from its CodeMirror mode; null without an outline. */
export function outlineFamily(
  info: Pick<LanguageInfo, "loader" | "mime"> | null | undefined,
): OutlineFamily | null {
  if (!info?.loader) return null;
  switch (info.loader) {
    case "javascript":
      return info.mime === "application/json" || info.mime === "application/ld+json"
        ? "json"
        : null;
    case "xml":
      return "xml";
    case "htmlmixed":
    case "htmlembedded":
    case "vue":
      return "html";
    case "yaml":
      return "yaml";
    case "gfm":
    case "markdown":
      return "markdown";
    case "toml":
      return "toml";
    case "properties":
      return "ini";
    default:
      return null;
  }
}

export interface OutlineResult {
  family: OutlineFamily;
  nodes: OutlineNode[];
  /** Nodes built (all levels). */
  count: number;
  /** The cap was reached: the outline is cut. */
  truncated: boolean;
}

/**
 * The outline of a document. Tree families need the editor's syntax tree (none gives no nodes);
 * the line families read the text.
 */
export function buildOutline(
  family: OutlineFamily,
  text: string,
  tree: SyntaxTreeLike | null,
  limit: number = MAX_NODES,
): OutlineResult {
  const budget = new Budget(limit);
  const nodes = TREE_FAMILIES.has(family)
    ? tree
      ? buildTreeOutline(family, text, tree, budget)
      : []
    : buildLineOutline(family, text, budget);
  return { family, nodes, count: budget.count, truncated: budget.truncated };
}

/** Whether a node's label or detail holds the query (case ignored). */
export function matches(node: OutlineNode, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;
  return node.label.toLowerCase().includes(q) || (node.detail ?? "").toLowerCase().includes(q);
}

/** The nodes that match the query, with their parents; everything for an empty query. */
export function filterOutline(nodes: readonly OutlineNode[], query: string): OutlineNode[] {
  if (!query.trim()) return [...nodes];
  const out: OutlineNode[] = [];
  for (const node of nodes) {
    const children = filterOutline(node.children, query);
    if (children.length > 0 || matches(node, query)) out.push({ ...node, children });
  }
  return out;
}

/** The nodes from the top to the innermost one holding the offset; empty when none does. */
export function pathAt(nodes: readonly OutlineNode[], offset: number): OutlineNode[] {
  const path: OutlineNode[] = [];
  let level: readonly OutlineNode[] = nodes;
  for (;;) {
    const holder = level.find((n) => n.from <= offset && offset <= n.to);
    if (!holder) return path;
    path.push(holder);
    level = holder.children;
  }
}

/** Every node id, depth first (tests, Collapse All). */
export function allIds(nodes: readonly OutlineNode[]): string[] {
  const out: string[] = [];
  const walk = (list: readonly OutlineNode[]) => {
    for (const n of list) {
      out.push(n.id);
      walk(n.children);
    }
  };
  walk(nodes);
  return out;
}
