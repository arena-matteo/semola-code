// Syntax colors (m1-syntax-highlighting, THINK decision 5): Lezer highlight tags (also those the
// legacy stream modes produce) mapped to the color theme's --wb-syntax-* variables. Since
// m1-syntax-palettes (THINK decision 1) each tag belongs to one of 32 categories whose own
// variable (--wb-syntax-c-*), set by a syntax palette, wins over the theme's token.
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t, type Tag } from "@lezer/highlight";
import type { Extension } from "@codemirror/state";

/** The 17 syntax tokens of a color theme (`--wb-syntax-<token>`, m1-themes). */
export type SyntaxToken =
  | "keyword"
  | "control"
  | "string"
  | "number"
  | "comment"
  | "type"
  | "function"
  | "variable"
  | "property"
  | "operator"
  | "punctuation"
  | "tag"
  | "attribute"
  | "meta"
  | "heading"
  | "link"
  | "invalid";

/**
 * A color category of the syntax palettes (m1-syntax-palettes, THINK decision 1): the tags it
 * colors, and where its color comes from when no palette sets it: its parent category, else the
 * theme's token. With no palette every tag shows the same token as before the categories.
 */
export interface SyntaxCategory {
  id: string;
  token: SyntaxToken;
  parent?: string;
  tags: readonly Tag[];
}

export const SYNTAX_CATEGORIES = [
  { id: "comment", token: "comment", tags: [t.comment, t.lineComment, t.blockComment] },
  { id: "docComment", token: "comment", parent: "comment", tags: [t.docComment] },
  {
    id: "keyword",
    token: "keyword",
    tags: [t.keyword, t.moduleKeyword, t.operatorKeyword, t.self],
  },
  { id: "controlKeyword", token: "control", tags: [t.controlKeyword] },
  { id: "definitionKeyword", token: "keyword", parent: "keyword", tags: [t.definitionKeyword] },
  { id: "modifier", token: "keyword", parent: "keyword", tags: [t.modifier] },
  { id: "atom", token: "keyword", parent: "keyword", tags: [t.atom, t.bool, t.null] },
  {
    id: "string",
    token: "string",
    tags: [t.string, t.special(t.string), t.character, t.attributeValue, t.docString],
  },
  { id: "escape", token: "meta", tags: [t.escape] },
  { id: "regexp", token: "meta", tags: [t.regexp] },
  { id: "number", token: "number", tags: [t.number, t.integer, t.float, t.unit] },
  { id: "type", token: "type", tags: [t.typeName] },
  { id: "primitiveType", token: "type", parent: "type", tags: [t.standard(t.typeName)] },
  { id: "className", token: "type", parent: "type", tags: [t.className] },
  { id: "namespace", token: "type", parent: "type", tags: [t.namespace] },
  {
    id: "variable",
    token: "variable",
    tags: [t.variableName, t.labelName, t.local(t.variableName)],
  },
  {
    id: "variableDefinition",
    token: "variable",
    parent: "variable",
    tags: [t.definition(t.variableName)],
  },
  { id: "constant", token: "variable", parent: "variable", tags: [t.constant(t.variableName)] },
  { id: "property", token: "property", tags: [t.propertyName, t.definition(t.propertyName)] },
  { id: "functionCall", token: "function", tags: [t.function(t.variableName)] },
  {
    id: "functionDefinition",
    token: "function",
    tags: [t.function(t.definition(t.variableName))],
  },
  { id: "method", token: "function", tags: [t.function(t.propertyName)] },
  {
    id: "operator",
    token: "operator",
    tags: [
      t.operator,
      t.compareOperator,
      t.arithmeticOperator,
      t.logicOperator,
      t.bitwiseOperator,
      t.updateOperator,
      t.definitionOperator,
      t.typeOperator,
      t.controlOperator,
    ],
  },
  { id: "derefOperator", token: "operator", parent: "operator", tags: [t.derefOperator] },
  { id: "punctuation", token: "punctuation", tags: [t.punctuation, t.separator] },
  {
    id: "bracket",
    token: "punctuation",
    parent: "punctuation",
    tags: [t.bracket, t.paren, t.brace, t.squareBracket, t.angleBracket],
  },
  { id: "tag", token: "tag", tags: [t.tagName] },
  { id: "attribute", token: "attribute", tags: [t.attributeName] },
  {
    id: "meta",
    token: "meta",
    tags: [t.meta, t.annotation, t.processingInstruction, t.documentMeta, t.macroName],
  },
  { id: "heading", token: "heading", tags: [t.heading] },
  { id: "link", token: "link", tags: [t.link, t.url] },
  { id: "invalid", token: "invalid", tags: [t.invalid, t.deleted] },
] as const satisfies readonly SyntaxCategory[];

export type CategoryId = (typeof SYNTAX_CATEGORIES)[number]["id"];
export const CATEGORY_IDS: readonly CategoryId[] = SYNTAX_CATEGORIES.map((c) => c.id);

/** A category's CSS variable, set by a syntax palette: `functionCall` → `--wb-syntax-c-function-call`. */
export function categoryVariable(id: string): string {
  return `--wb-syntax-c-${id.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

const byId = new Map<string, SyntaxCategory>(SYNTAX_CATEGORIES.map((c) => [c.id, c]));

/** The color of a category: its variable, else its parent's, else the theme's token. */
export function categoryColor(id: string): string {
  const category = byId.get(id)!;
  const fallback = category.parent
    ? categoryColor(category.parent)
    : `var(--wb-syntax-${category.token})`;
  return `var(${categoryVariable(id)}, ${fallback})`;
}

/** Each theme token's tags, through the categories that end at it. */
export const SYNTAX_TAGS = Object.fromEntries(
  [...new Set(SYNTAX_CATEGORIES.map((c) => c.token))].map((token) => [
    token,
    SYNTAX_CATEGORIES.filter((c) => c.token === token).flatMap((c) => [...c.tags]),
  ]),
) as Record<SyntaxToken, Tag[]>;

const color = (token: string) => `var(--wb-syntax-${token})`;

// One rule per tag: a second rule for the same tag replaces the first (before m1-syntax-palettes
// the bold of headings and the underline of links took away their color).
const STYLES: Partial<Record<CategoryId, Record<string, string>>> = {
  heading: { fontWeight: "bold" },
  link: { textDecoration: "underline" },
};

export const syntaxStyle = HighlightStyle.define([
  ...SYNTAX_CATEGORIES.map((c) => ({
    tag: [...c.tags],
    color: categoryColor(c.id),
    ...STYLES[c.id as CategoryId],
  })),
  { tag: t.inserted, color: color("comment") },
  { tag: t.strong, fontWeight: "bold" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
]);

/** The editor's syntax colors; nothing is colored until a language is loaded. */
export function syntaxColors(): Extension {
  return syntaxHighlighting(syntaxStyle);
}

let classes: Map<string, CategoryId> | null = null;

/**
 * The category of a token span's highlight class (m1-syntax-palettes CR-001, THINK r2 14): the
 * preview of the Syntax Colors tab tells which category the user points at. Null for a class of
 * no category (plain text, bold, italic).
 */
export function categoryOfClass(cls: string): CategoryId | null {
  if (!classes) {
    classes = new Map();
    for (const c of SYNTAX_CATEGORIES)
      for (const tag of c.tags) {
        const name = syntaxStyle.style([tag]);
        if (name && !classes.has(name)) classes.set(name, c.id);
      }
  }
  return classes.get(cls) ?? null;
}

/** The category of the token at `element` (its own span or the nearest one around it). */
export function categoryAt(element: Element | null, stop: Element): CategoryId | null {
  for (let e = element; e && e !== stop; e = e.parentElement) {
    const id = categoryOfClass(e.className) ?? [...e.classList].map(categoryOfClass).find(Boolean);
    if (id) return id;
  }
  return null;
}
