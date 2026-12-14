// The outline's node type and the helpers its builders share (m1-outline-json-xml, THINK
// decision 2).

export type OutlineKind =
  | "object"
  | "array"
  | "key"
  | "element"
  | "attribute"
  | "scalar"
  | "document"
  | "heading"
  | "section";

export interface OutlineNode {
  /** Stable while the structure around it stays: the parent's id and the label. */
  id: string;
  label: string;
  /** Shown after the label, dimmed: a value, `{3}`, `[2]`, an XML id or name. */
  detail?: string;
  kind: OutlineKind;
  /** Offsets in the document: the node's whole range. */
  from: number;
  to: number;
  children: OutlineNode[];
}

/** Families with a builder; the first five read the editor's syntax tree. */
export type OutlineFamily = "json" | "xml" | "html" | "yaml" | "markdown" | "toml" | "ini";

/** Counts the nodes against the cap; builders ask before adding one. */
export class Budget {
  count = 0;
  truncated = false;
  constructor(readonly limit: number) {}
  take(): boolean {
    if (this.count >= this.limit) {
      this.truncated = true;
      return false;
    }
    this.count += 1;
    return true;
  }
}

/** Makes sibling ids unique: a repeated label gets `#2`, `#3`… */
export class Ids {
  private readonly seen = new Map<string, number>();
  constructor(private readonly parent: string) {}
  next(label: string): string {
    const n = (this.seen.get(label) ?? 0) + 1;
    this.seen.set(label, n);
    return `${this.parent}/${label}${n > 1 ? `#${n}` : ""}`;
  }
}

/** A value shortened to one line for a node's detail. */
export function shorten(text: string, max = 60): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1)}…` : line;
}
