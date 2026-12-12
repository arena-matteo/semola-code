// Syntax colors (m1-syntax-highlighting, THINK decision 5): Lezer highlight tags (also those the
// legacy stream modes produce) mapped to the style tokens' --wb-syntax-* variables, so the light
// and dark palettes, and later m1-themes, decide the colors.
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";
import type { Extension } from "@codemirror/state";

const color = (token: string) => `var(--wb-syntax-${token})`;

/** Each syntax token's tags. */
export const SYNTAX_TAGS = {
  keyword: [
    t.keyword,
    t.modifier,
    t.definitionKeyword,
    t.moduleKeyword,
    t.operatorKeyword,
    t.self,
    t.null,
    t.bool,
    t.atom,
  ],
  control: [t.controlKeyword],
  string: [t.string, t.special(t.string), t.character, t.attributeValue, t.docString],
  number: [t.number, t.integer, t.float, t.unit],
  comment: [t.comment, t.lineComment, t.blockComment, t.docComment],
  type: [t.typeName, t.className, t.namespace, t.standard(t.typeName)],
  function: [
    t.function(t.variableName),
    t.function(t.propertyName),
    t.function(t.definition(t.variableName)),
  ],
  variable: [t.variableName, t.definition(t.variableName), t.labelName, t.local(t.variableName)],
  property: [t.propertyName, t.definition(t.propertyName)],
  operator: [
    t.operator,
    t.compareOperator,
    t.arithmeticOperator,
    t.logicOperator,
    t.bitwiseOperator,
    t.updateOperator,
    t.definitionOperator,
    t.derefOperator,
    t.typeOperator,
    t.controlOperator,
  ],
  punctuation: [
    t.punctuation,
    t.separator,
    t.bracket,
    t.paren,
    t.brace,
    t.squareBracket,
    t.angleBracket,
  ],
  tag: [t.tagName],
  attribute: [t.attributeName],
  meta: [
    t.meta,
    t.annotation,
    t.processingInstruction,
    t.documentMeta,
    t.macroName,
    t.escape,
    t.regexp,
  ],
  heading: [t.heading],
  link: [t.link, t.url],
  invalid: [t.invalid, t.deleted],
} as const;

export const syntaxStyle = HighlightStyle.define([
  ...Object.entries(SYNTAX_TAGS).map(([token, tag]) => ({ tag: [...tag], color: color(token) })),
  { tag: t.inserted, color: color("comment") },
  { tag: t.heading, fontWeight: "bold" },
  { tag: t.strong, fontWeight: "bold" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: t.link, textDecoration: "underline" },
]);

/** The editor's syntax colors; nothing is colored until a language is loaded. */
export function syntaxColors(): Extension {
  return syntaxHighlighting(syntaxStyle);
}
