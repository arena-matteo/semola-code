// Builders that read the editor's syntax tree (m1-outline-json-xml, THINK decision 2): JSON, XML,
// HTML (and Vue), YAML and Markdown, with the node names of their Lezer grammars. Error nodes of
// incomplete text are skipped, so the parts that parse stay in the outline.
import { Ids, shorten, type Budget, type OutlineFamily, type OutlineNode } from "./nodes";

/** The part of a Lezer syntax node the builders use (a SyntaxNode fits). */
export interface SyntaxNodeLike {
  readonly name: string;
  readonly from: number;
  readonly to: number;
  readonly firstChild: SyntaxNodeLike | null;
  readonly nextSibling: SyntaxNodeLike | null;
  readonly type: { readonly isError: boolean };
}

/** The part of a Lezer tree the builders use (a Tree fits). */
export interface SyntaxTreeLike {
  readonly topNode: SyntaxNodeLike;
}

function children(node: SyntaxNodeLike): SyntaxNodeLike[] {
  const out: SyntaxNodeLike[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) if (!c.type.isError) out.push(c);
  return out;
}

function child(node: SyntaxNodeLike, name: string): SyntaxNodeLike | null {
  return children(node).find((c) => c.name === name) ?? null;
}

interface Ctx {
  text: string;
  budget: Budget;
}

const slice = (ctx: Ctx, n: SyntaxNodeLike) => ctx.text.slice(n.from, n.to);

export function buildTreeOutline(
  family: OutlineFamily,
  text: string,
  tree: SyntaxTreeLike,
  budget: Budget,
): OutlineNode[] {
  const ctx: Ctx = { text, budget };
  const top = tree.topNode;
  switch (family) {
    case "json":
      return jsonTop(ctx, top);
    case "xml":
      return xmlElements(ctx, top, new Ids(""), true);
    case "html":
      return xmlElements(ctx, top, new Ids(""), false);
    case "yaml":
      return yamlTop(ctx, top);
    case "markdown":
      return markdownHeadings(ctx, top);
    default:
      return [];
  }
}

// ---------------------------------------------------------------------------------------- JSON

const JSON_VALUES = new Set(["Object", "Array", "String", "Number", "True", "False", "Null"]);

function jsonTop(ctx: Ctx, top: SyntaxNodeLike): OutlineNode[] {
  const value = children(top).find((c) => JSON_VALUES.has(c.name));
  if (!value) return [];
  const ids = new Ids("");
  if (value.name === "Object") return jsonProperties(ctx, value, ids);
  if (value.name === "Array") return jsonItems(ctx, value, ids);
  if (!ctx.budget.take()) return [];
  const label = shorten(slice(ctx, value));
  return [
    { id: ids.next(label), label, kind: "scalar", from: value.from, to: value.to, children: [] },
  ];
}

function jsonKey(raw: string): string {
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "string") return parsed;
  } catch {
    // Not a valid JSON string (JSON5 keys, broken escapes): shown as written.
  }
  return raw.replace(/^["']|["']$/g, "");
}

/** A node for a JSON value under `label`: objects and arrays get their children and a count. */
function jsonNode(
  ctx: Ctx,
  label: string,
  id: string,
  value: SyntaxNodeLike | null,
  from: number,
  to: number,
): OutlineNode {
  if (value?.name === "Object") {
    const kids = jsonProperties(ctx, value, new Ids(id));
    const n = children(value).filter((c) => c.name === "Property").length;
    return { id, label, detail: `{${n}}`, kind: "object", from, to, children: kids };
  }
  if (value?.name === "Array") {
    const kids = jsonItems(ctx, value, new Ids(id));
    const n = children(value).filter((c) => JSON_VALUES.has(c.name)).length;
    return { id, label, detail: `[${n}]`, kind: "array", from, to, children: kids };
  }
  const detail = value ? shorten(slice(ctx, value)) : "";
  return { id, label, detail, kind: "key", from, to, children: [] };
}

function jsonProperties(ctx: Ctx, object: SyntaxNodeLike, ids: Ids): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (const prop of children(object)) {
    if (prop.name !== "Property") continue;
    const name = child(prop, "PropertyName");
    if (!name || !ctx.budget.take()) {
      if (!name) continue;
      break;
    }
    const label = jsonKey(slice(ctx, name));
    const value = children(prop).find((c) => JSON_VALUES.has(c.name)) ?? null;
    out.push(jsonNode(ctx, label, ids.next(label), value, prop.from, prop.to));
  }
  return out;
}

function jsonItems(ctx: Ctx, array: SyntaxNodeLike, ids: Ids): OutlineNode[] {
  const out: OutlineNode[] = [];
  let index = 0;
  for (const item of children(array)) {
    if (!JSON_VALUES.has(item.name)) continue;
    if (!ctx.budget.take()) break;
    const label = String(index++);
    out.push(jsonNode(ctx, label, ids.next(label), item, item.from, item.to));
  }
  return out;
}

// ------------------------------------------------------------------------------- XML and HTML

function attributes(
  ctx: Ctx,
  tag: SyntaxNodeLike,
): { name: string; value: string; node: SyntaxNodeLike }[] {
  const out: { name: string; value: string; node: SyntaxNodeLike }[] = [];
  for (const a of children(tag)) {
    if (a.name !== "Attribute") continue;
    const name = child(a, "AttributeName");
    if (!name) continue;
    const value = child(a, "AttributeValue") ?? child(a, "UnquotedAttributeValue");
    out.push({
      name: slice(ctx, name),
      value: value ? slice(ctx, value).replace(/^["']|["']$/g, "") : "",
      node: a,
    });
  }
  return out;
}

/** The element children of a node as outline nodes: XML with attribute nodes, HTML without. */
function xmlElements(ctx: Ctx, parent: SyntaxNodeLike, ids: Ids, xml: boolean): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (const el of children(parent)) {
    if (el.name !== "Element") continue;
    const tag = child(el, "OpenTag") ?? child(el, "SelfClosingTag");
    const tagName = tag && child(tag, "TagName");
    if (!tag || !tagName) {
      // An element whose tag did not parse: its children may still have.
      out.push(...xmlElements(ctx, el, ids, xml));
      continue;
    }
    if (!ctx.budget.take()) break;
    const name = slice(ctx, tagName);
    const attrs = attributes(ctx, tag);
    let label = name;
    let detail: string | undefined;
    if (xml) {
      const named = attrs.find((a) => a.name === "id") ?? attrs.find((a) => a.name === "name");
      if (named) detail = shorten(named.value);
    } else {
      const id = attrs.find((a) => a.name.toLowerCase() === "id")?.value.trim();
      const classes = attrs
        .find((a) => a.name.toLowerCase() === "class")
        ?.value.split(/\s+/)
        .filter(Boolean);
      label = `${name}${id ? `#${id}` : ""}${classes?.length ? `.${classes.join(".")}` : ""}`;
    }
    const id = ids.next(label);
    const own = new Ids(id);
    const kids: OutlineNode[] = [];
    if (xml) {
      for (const a of attrs) {
        if (!ctx.budget.take()) break;
        const aLabel = `@${a.name}`;
        kids.push({
          id: own.next(aLabel),
          label: aLabel,
          detail: shorten(a.value),
          kind: "attribute",
          from: a.node.from,
          to: a.node.to,
          children: [],
        });
      }
    }
    kids.push(...xmlElements(ctx, el, own, xml));
    out.push({
      id,
      label,
      ...(detail ? { detail } : {}),
      kind: "element",
      from: el.from,
      to: el.to,
      children: kids,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------- YAML

const YAML_MAPS = new Set(["BlockMapping", "FlowMapping"]);
const YAML_SEQS = new Set(["BlockSequence", "FlowSequence"]);
const YAML_SCALARS = new Set(["Literal", "QuotedLiteral", "BlockLiteral", "Alias"]);

function yamlTop(ctx: Ctx, stream: SyntaxNodeLike): OutlineNode[] {
  const docs = children(stream).filter((c) => c.name === "Document");
  if (docs.length <= 1) {
    const value = docs[0] ? yamlValue(docs[0]) : null;
    return value ? yamlContent(ctx, value, new Ids("")) : [];
  }
  const ids = new Ids("");
  const out: OutlineNode[] = [];
  docs.forEach((doc, i) => {
    if (!ctx.budget.take()) return;
    const label = String(i + 1);
    const id = ids.next(label);
    const value = yamlValue(doc);
    out.push({
      id,
      label,
      kind: "document",
      from: doc.from,
      to: doc.to,
      children: value ? yamlContent(ctx, value, new Ids(id)) : [],
    });
  });
  return out;
}

/** The value inside a Document, Pair or Item (after its key, anchors and tags). */
function yamlValue(node: SyntaxNodeLike): SyntaxNodeLike | null {
  const kids = children(node);
  for (let i = kids.length - 1; i >= 0; i--) {
    const k = kids[i]!;
    if (YAML_MAPS.has(k.name) || YAML_SEQS.has(k.name) || YAML_SCALARS.has(k.name)) return k;
    if (k.name === "Key") return null;
  }
  return null;
}

function yamlContent(ctx: Ctx, value: SyntaxNodeLike, ids: Ids): OutlineNode[] {
  if (YAML_MAPS.has(value.name)) return yamlPairs(ctx, value, ids);
  if (YAML_SEQS.has(value.name)) return yamlItems(ctx, value, ids);
  return [];
}

function yamlNode(
  ctx: Ctx,
  label: string,
  id: string,
  value: SyntaxNodeLike | null,
  from: number,
  to: number,
): OutlineNode {
  if (value && YAML_MAPS.has(value.name)) {
    const n = children(value).filter((c) => c.name === "Pair").length;
    const kids = yamlPairs(ctx, value, new Ids(id));
    return { id, label, detail: `{${n}}`, kind: "object", from, to, children: kids };
  }
  if (value && YAML_SEQS.has(value.name)) {
    const n = children(value).filter((c) => c.name === "Item").length;
    const kids = yamlItems(ctx, value, new Ids(id));
    return { id, label, detail: `[${n}]`, kind: "array", from, to, children: kids };
  }
  const detail = value ? shorten(slice(ctx, value)) : "";
  return { id, label, detail, kind: "key", from, to, children: [] };
}

function yamlPairs(ctx: Ctx, map: SyntaxNodeLike, ids: Ids): OutlineNode[] {
  const out: OutlineNode[] = [];
  for (const pair of children(map)) {
    if (pair.name !== "Pair") continue;
    const key = child(pair, "Key");
    if (!ctx.budget.take()) break;
    const raw = key ? slice(ctx, key).trim() : "";
    const label = raw.replace(/^["']|["']$/g, "") || "?";
    out.push(yamlNode(ctx, label, ids.next(label), yamlValue(pair), pair.from, pair.to));
  }
  return out;
}

function yamlItems(ctx: Ctx, seq: SyntaxNodeLike, ids: Ids): OutlineNode[] {
  const out: OutlineNode[] = [];
  let index = 0;
  for (const item of children(seq)) {
    if (item.name !== "Item") continue;
    if (!ctx.budget.take()) break;
    const label = String(index++);
    out.push(yamlNode(ctx, label, ids.next(label), yamlValue(item), item.from, item.to));
  }
  return out;
}

// ------------------------------------------------------------------------------------ Markdown

const HEADING = /^(?:ATXHeading([1-6])|SetextHeading([12]))$/;

/** A heading without the `#` that close it, which come after a space. */
function withoutClosing(label: string): string {
  let end = label.length;
  while (label[end - 1] === "#") end--;
  return end < label.length && /\s/.test(label[end - 1] ?? "") ? label.slice(0, end).trim() : label;
}

/** Headings nested by level; each covers its section, up to the next heading as high. */
function markdownHeadings(ctx: Ctx, doc: SyntaxNodeLike): OutlineNode[] {
  const found: { level: number; label: string; from: number; to: number }[] = [];
  for (const c of children(doc)) {
    const m = HEADING.exec(c.name);
    if (!m) continue;
    const level = Number(m[1] ?? m[2]);
    const raw = slice(ctx, c);
    const label = c.name.startsWith("ATX")
      ? withoutClosing(raw.replace(/^\s*#{1,6}\s*/, "").trim())
      : (raw.split("\n")[0] ?? "").trim();
    found.push({ level, label: label || "#".repeat(level), from: c.from, to: c.to });
  }
  const out: OutlineNode[] = [];
  const stack: { level: number; node: OutlineNode; ids: Ids }[] = [];
  const top = new Ids("");
  found.forEach((h, i) => {
    if (!ctx.budget.take()) return;
    let end = ctx.text.length;
    for (let j = i + 1; j < found.length; j++) {
      if (found[j]!.level <= h.level) {
        end = found[j]!.from;
        break;
      }
    }
    while (end > h.to && /\s/.test(ctx.text[end - 1]!)) end--;
    while (stack.length && stack[stack.length - 1]!.level >= h.level) stack.pop();
    const parent = stack[stack.length - 1];
    const id = (parent?.ids ?? top).next(h.label);
    const node: OutlineNode = {
      id,
      label: h.label,
      kind: "heading",
      from: h.from,
      to: end,
      children: [],
    };
    (parent ? parent.node.children : out).push(node);
    stack.push({ level: h.level, node, ids: new Ids(id) });
  });
  return out;
}
