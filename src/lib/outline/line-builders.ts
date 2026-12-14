// Builders that read lines (m1-outline-json-xml, THINK decision 2): TOML and INI/properties have
// no syntax tree in the editor (legacy stream modes), and their structure is line based.
import { Ids, shorten, type Budget, type OutlineFamily, type OutlineNode } from "./nodes";

interface Line {
  text: string;
  from: number;
  /** End offset, without the line break. */
  to: number;
}

function lines(text: string): Line[] {
  const out: Line[] = [];
  let from = 0;
  for (const raw of text.split("\n")) {
    const body = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    out.push({ text: body, from, to: from + body.length });
    from += raw.length + 1;
  }
  return out;
}

export function buildLineOutline(
  family: OutlineFamily,
  text: string,
  budget: Budget,
): OutlineNode[] {
  if (family === "toml") return toml(text, budget);
  if (family === "ini") return ini(text, budget);
  return [];
}

/** A container node of the line outlines and the ids of its children. */
interface Holder {
  node: OutlineNode | null;
  list: OutlineNode[];
  ids: Ids;
  /** Named children (tables and dotted keys) by label. */
  named: Map<string, Holder>;
}

function holder(node: OutlineNode | null, list: OutlineNode[], id: string): Holder {
  return { node, list, ids: new Ids(id), named: new Map() };
}

/** Widens a node (and its parents) to end at `to`. */
function extend(chain: readonly Holder[], to: number): void {
  for (const h of chain) if (h.node && h.node.to < to) h.node.to = to;
}

// ---------------------------------------------------------------------------------------- TOML

/** Splits a dotted TOML name (`a."b.c".d`) into its parts, quotes removed. */
export function tomlPath(name: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const ch of name.trim()) {
    if (quote) {
      if (ch === quote) quote = null;
      else current += ch;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === ".") {
      parts.push(current.trim());
      current = "";
    } else current += ch;
  }
  parts.push(current.trim());
  return parts.filter((p) => p.length > 0);
}

/** Brackets still open after a value's text, strings and comments left out. */
function openBrackets(value: string, depth: number): number {
  let quote: string | null = null;
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]!;
    if (quote) {
      if (ch === "\\" && quote === '"') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === "#") break;
    else if (ch === "[" || ch === "{") depth++;
    else if (ch === "]" || ch === "}") depth--;
  }
  return Math.max(0, depth);
}

const TOML_TABLE = /^\s*\[\s*([^[\]]+?)\s*\]\s*(?:#.*)?$/;
const TOML_ARRAY_TABLE = /^\s*\[\[\s*([^[\]]+?)\s*\]\]\s*(?:#.*)?$/;
const TOML_KEY =
  /^\s*((?:[A-Za-z0-9_-]+|"[^"]*"|'[^']*')(?:\s*\.\s*(?:[A-Za-z0-9_-]+|"[^"]*"|'[^']*'))*)\s*=\s*(.*)$/;

function toml(text: string, budget: Budget): OutlineNode[] {
  const out: OutlineNode[] = [];
  const root = holder(null, out, "");
  /** The table the keys go to, and its parents. */
  let chain: Holder[] = [root];
  /** Inside a multi-line string or an array/inline table spread over lines. */
  let multiline: '"""' | "'''" | null = null;
  let depth = 0;
  let lastKey: Holder[] | null = null;
  let full = false;

  /** The named child of `parent`, made when missing (a table or a dotted key part). */
  const named = (
    parent: Holder,
    label: string,
    kind: OutlineNode["kind"],
    from: number,
    to: number,
  ): Holder | null => {
    const found = parent.named.get(label);
    if (found) return found;
    if (!budget.take()) {
      full = true;
      return null;
    }
    const node: OutlineNode = { id: parent.ids.next(label), label, kind, from, to, children: [] };
    parent.list.push(node);
    const h = holder(node, node.children, node.id);
    parent.named.set(label, h);
    return h;
  };

  for (const line of lines(text)) {
    if (full) break;
    const t = line.text;
    if (multiline) {
      if (t.includes(multiline)) multiline = null;
      if (lastKey) extend(lastKey, line.to);
      continue;
    }
    if (depth > 0) {
      depth = openBrackets(t, depth);
      if (lastKey) extend(lastKey, line.to);
      continue;
    }
    const trimmed = t.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const arrayTable = TOML_ARRAY_TABLE.exec(t);
    const table = arrayTable ? null : TOML_TABLE.exec(t);
    if (arrayTable || table) {
      const path = tomlPath((arrayTable ?? table)![1]!);
      if (path.length === 0) continue;
      let parent = root;
      const next: Holder[] = [root];
      for (const [i, part] of path.entries()) {
        const last = i === path.length - 1;
        const h = named(parent, part, last && arrayTable ? "array" : "section", line.from, line.to);
        if (!h) break;
        next.push(h);
        parent = h;
      }
      if (full) break;
      if (arrayTable) {
        // Each [[name]] is one more item of the array.
        const label = String(parent.list.length);
        if (!budget.take()) break;
        const node: OutlineNode = {
          id: parent.ids.next(label),
          label,
          kind: "object",
          from: line.from,
          to: line.to,
          children: [],
        };
        parent.list.push(node);
        if (parent.node) parent.node.detail = `[${parent.list.length}]`;
        next.push(holder(node, node.children, node.id));
      }
      chain = next;
      extend(chain, line.to);
      lastKey = null;
      continue;
    }
    const key = TOML_KEY.exec(t);
    if (!key) continue;
    const path = tomlPath(key[1]!);
    const value = key[2]!;
    let parent = chain[chain.length - 1]!;
    const keyChain = [...chain];
    for (const part of path.slice(0, -1)) {
      const h = named(parent, part, "object", line.from, line.to);
      if (!h) break;
      keyChain.push(h);
      parent = h;
    }
    if (full || !budget.take()) break;
    const label = path[path.length - 1]!;
    const node: OutlineNode = {
      id: parent.ids.next(label),
      label,
      detail: shorten(value.replace(/\s+#.*$/, "")),
      kind: "key",
      from: line.from,
      to: line.to,
      children: [],
    };
    parent.list.push(node);
    lastKey = [...keyChain, holder(node, node.children, node.id)];
    extend(lastKey, line.to);
    // A value that goes on: a multi-line string, or an array or inline table left open.
    const triple = /("""|''')/.exec(value);
    if (triple && value.split(triple[1]!).length === 2) multiline = triple[1] as '"""' | "'''";
    else depth = openBrackets(value, 0);
    if (multiline || depth > 0) node.detail = `${node.detail ?? ""}…`;
  }
  return out;
}

// ------------------------------------------------------------------------- INI and properties

const INI_SECTION = /^\s*\[([^\]]+)\]\s*(?:[;#].*)?$/;
const INI_KEY = /^\s*((?:\\.|[^=:\s\\])(?:\\.|[^=:\\])*?)\s*(?:[=:]\s*(.*)|\s+(\S.*))?$/;

/** Whether a line goes on in the next one (an odd number of backslashes at its end). */
function continues(text: string): boolean {
  const m = /\\+$/.exec(text);
  return m !== null && m[0].length % 2 === 1;
}

function ini(text: string, budget: Budget): OutlineNode[] {
  const out: OutlineNode[] = [];
  const root = holder(null, out, "");
  let current: Holder[] = [root];
  let continued: OutlineNode | null = null;

  for (const line of lines(text)) {
    if (continued) {
      continued.to = line.to;
      extend(current, line.to);
      if (!continues(line.text)) continued = null;
      continue;
    }
    const trimmed = line.text.trim();
    if (!trimmed || /^[;#!]/.test(trimmed)) continue;
    const section = INI_SECTION.exec(line.text);
    if (section) {
      if (!budget.take()) break;
      const label = section[1]!.trim();
      const node: OutlineNode = {
        id: root.ids.next(label),
        label,
        kind: "section",
        from: line.from,
        to: line.to,
        children: [],
      };
      out.push(node);
      current = [root, holder(node, node.children, node.id)];
      continue;
    }
    const key = INI_KEY.exec(line.text);
    if (!key) continue;
    if (!budget.take()) break;
    const parent = current[current.length - 1]!;
    const label = key[1]!.replace(/\\(.)/g, "$1").trim();
    const value = (key[2] ?? key[3] ?? "").replace(/\\$/, "");
    const node: OutlineNode = {
      id: parent.ids.next(label),
      label,
      detail: shorten(value),
      kind: "key",
      from: line.from,
      to: line.to,
      children: [],
    };
    parent.list.push(node);
    extend(current, line.to);
    if (continues(line.text)) continued = node;
  }
  return out;
}
