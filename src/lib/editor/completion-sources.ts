// What the autocomplete offers (m1-autocomplete-basic, THINK decisions 2 and 3): the keywords of the
// language at the cursor, the words of the file, the symbols of JSON, XML, HTML and CSS and the
// words learned from the user's corrections, merged into one list without repeats. Loaded on first
// use by completion.ts, with CodeMirror's autocomplete package.
//
// A choice completes the word being typed and touches nothing else: it adds no quote, bracket or
// colon and replaces nothing after the cursor (review rounds 1-4: every addition broke some text).
import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  moveCompletionSelection,
  pickedCompletion,
  startCompletion,
  type Completion,
  CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, type Extension, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { getStyleTags, type Tag, tags as t } from "@lezer/highlight";
import type { LanguageInfo } from "../languages";
import { t as text } from "../i18n";
import { learnedOn, suggestionsOn } from "./completion-options";
import { keywordFile, type KeywordList } from "./keywords";

/** Where a suggestion comes from: what the log says of an accepted one. */
export type SuggestionSource = "keyword" | "word" | "symbol" | "learned";

export interface Suggestion extends Completion {
  source: SuggestionSource;
  /** A keyword of a language that ignores case: the form for what is typed in capitals, or not. */
  capitals?: boolean;
}

/** The learned words the sources need (lib/languages, `learning`). */
export interface LearnedWords {
  suggest(language: string, prefix: string, previous?: string | null, limit?: number): string[];
  following(language: string, previous: string): string[];
  knows(language: string, word: string): boolean;
}

export { closeCompletion as closeList } from "@codemirror/autocomplete";

/** What a document's language completes with. */
export interface CompletionSetup {
  /** Registry id, for the learned words. */
  language: string;
  /** Prose, plain text and what has no fitting grammar: suggestions only when asked for. */
  prose: boolean;
  /** Keywords of the language, and of the ones it holds (HTML, Vue). */
  keywords: KeywordList | null;
  script: KeywordList | null;
  typescript: KeywordList | null;
  style: KeywordList | null;
  /** The packages' own sources. */
  css: CompletionSource | null;
  html: CompletionSource | null;
  /** The properties, values and pseudo-classes of CSS, for a place told by the text. */
  names: Record<"properties" | "values" | "pseudo", readonly Completion[]> | null;
  /** The `$` is the sign of a use and not part of the name (`$dir` for `dir=...`). */
  sigil: boolean;
  /** XML and JSON: their symbols come from the document. */
  structure: "json" | "xml" | null;
  learned: LearnedWords | null;
}

/** Typed characters before the list shows by itself. */
export const MIN_TYPED = 2;
/** Characters read on each side of the cursor for the words of the file. */
export const WORDS_REACH = 100_000;
/** The same for the keys of a JSON document and the variables of a style sheet. */
const KEYS_REACH = 1_000_000;
/** Words, or symbols, taken from a document at most. */
export const MAX_WORDS = 5_000;
/** Characters read before the cursor for the previous word or sign. */
const NEAR = 300;
/** The longest key offered. */
const MAX_KEY = 200;
/** Characters of a JSON line whose quotes are counted, on each side of the cursor. */
const LINE_REACH = 1_000_000;
/** Characters searched back for the start of a declaration or of a tag. */
const RULE_REACH = 2_000;
/** Characters searched for an open quote or comment. */
const QUOTE_REACH = 20_000;

/** The order between suggestions that match as well: the closer to the text, the higher. */
const BOOST = { next: 5, symbol: 4, word: 3, keyword: 2, learned: 1 } as const;

type Node = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

/** Time given to the grammar to reach the cursor, in ms; what it has read is kept. */
const PARSE_TIME = 30;

/**
 * The syntax tree up to `pos`. In a long document the editor may still be reading it in the
 * background: without the part at the cursor, comments and strings would look like code.
 */
const treeTo = (state: EditorState, pos: number) =>
  ensureSyntaxTree(state, pos, PARSE_TIME) ?? syntaxTree(state);

/**
 * The innermost node before `pos`. `resolveInner` starts from the last node it gave, to anyone: from
 * the quote of a `style` attribute, at which the matching of brackets looks, it would not see the CSS
 * inside. So it is first sent away. The packages, which ask again, then start from this node.
 */
function nodeBefore(state: EditorState, pos: number): Node {
  const tree = treeTo(state, pos);
  tree.resolveInner(0, 1);
  return tree.resolveInner(pos, -1);
}

function hasTag(node: Node, wanted: Tag): boolean {
  return getStyleTags(node)?.tags.some((tag) => tag.set.includes(wanted)) ?? false;
}

function ancestor(node: Node | null, ...names: string[]): Node | null {
  for (let n = node; n; n = n.parent) if (names.includes(n.name)) return n;
  return null;
}

/** The nodes of a heredoc, which have no color. */
const HEREDOC = /heredoc|nowdoc/i;
/** Nodes that hold prose inside code or markup. */
const TEXT_NODES = ["TextInterpolation", "JSXText"];

/** The keywords and the package source that hold at `node`: HTML and Vue hold other languages. */
function placeOf(setup: CompletionSetup, state: EditorState, node: Node) {
  if (!setup.html) {
    // The HTML around the code of a PHP file, which its grammar reads as plain text, the text of a
    // JSX element, the text of an XML document.
    const text =
      TEXT_NODES.some((name) => ancestor(node, name) !== null) ||
      (node.name === "Text" && (setup.structure === "xml" || node.parent?.name === "Template"));
    return { keywords: text ? null : setup.keywords, css: setup.css, html: null, text };
  }
  for (let n: Node | null = node; n; n = n.parent) {
    // "Styles" is the content of a style attribute.
    if (n.name === "StyleSheet" || n.name === "Styles") {
      return { keywords: setup.style, css: setup.css, html: null, text: false };
    }
    if (n.name === "Script" || n.name === "SingleExpression") {
      const open = ancestor(n.parent, "Element")?.getChild("OpenTag");
      const typed = open && /\blang\s*=\s*["']?tsx?\b/.test(state.sliceDoc(open.from, open.to));
      const keywords = typed ? setup.typescript : setup.script;
      return { keywords, css: null, html: null, text: false };
    }
  }
  const inTag = ancestor(node, "OpenTag", "CloseTag", "SelfClosingTag", "IncompleteCloseTag");
  const mismatched = ancestor(node, "MismatchedCloseTag");
  const html = inTag || mismatched ? setup.html : null;
  return { keywords: null, css: null, html, text: html === null };
}

/** The text of the `style` attribute being written, also without its last quote, or null. */
function styleAttribute(state: EditorState, node: Node, pos: number): string | null {
  if (hasTag(node, t.comment) || ancestor(node, "StyleSheet", "Script", "SingleExpression")) {
    return null;
  }
  const before = state.sliceDoc(Math.max(0, pos - RULE_REACH), pos);
  const open = /<[a-z][\w:.-]*\s(?:[^<>]*\s)?style\s*=\s*(?:"([^"]*)|'([^']*))$/i.exec(before);
  return open ? (open[1] ?? open[2]!) : null;
}

/**
 * A piece of a style sheet without what may hold a bracket, colon or semicolon of its own: comments,
 * strings, addresses, interpolations. `slashes`: two of them open a comment (Sass, Less).
 */
function plain(text: string, slashes: boolean): string {
  const parts = [
    String.raw`/\*[^]*?\*/`,
    String.raw`"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'`,
    String.raw`url\([^)"']*\)|[#@]\{[^{}]*\}`,
    ...(slashes ? [String.raw`(?<!:)//[^\n]*\n`] : []),
  ];
  return text.replace(new RegExp(parts.join("|"), "gi"), (part) => (part[0] === "/" ? " " : "x"));
}

/** Whether the text of a `style` attribute ends inside a string or an address. */
const inStyleString = (attribute: string): boolean =>
  /(?:["'])|(?:url\([^)]*$)/i.test(plain(attribute, false));

/** The declaration being written before `pos`, from the last bracket or semicolon. */
function declarationBefore(state: EditorState, node: Node, pos: number, language: string): string {
  // In a page, not from the markup before the style sheet.
  const sheet = ancestor(node, "StyleSheet");
  let start = Math.max(
    0,
    pos - RULE_REACH,
    sheet?.from ?? 0,
    language === "sass" ? state.doc.lineAt(pos).from : 0,
  );
  if (start === pos - RULE_REACH) {
    // A line that is cut may begin inside an address, where two slashes are no comment, and the next
    // one inside a comment: the grammar tells.
    const next = state.doc.lineAt(start).to + 1;
    if (next <= pos) start = next;
    const node = treeTo(state, pos).cursorAt(start, 1).node;
    if (node.from < start && hasTag(node, t.comment)) start = Math.min(node.to, pos);
  }
  const text = plain(state.sliceDoc(start, pos), /^(?:s[ac]ss|less)$/.test(language));
  return text.slice(Math.max(...["{", "}", ";"].map((sign) => text.lastIndexOf(sign))) + 1);
}

/** Whether the text ends in a heredoc of PHP whose closing name is not there yet. */
function inOpenHeredoc(before: string, at: (index: number) => Node): boolean {
  const signs = /(?<!<)<<<[ \t]*(["']?)([\p{L}_][\p{L}\p{N}_]*)\1\r?\n/gu;
  const last = [...before.matchAll(signs)].reverse().find(({ index }) => {
    const sign = at(index);
    const text = hasTag(sign, t.comment) || hasTag(sign, t.string);
    // Only a closed heredoc has a node: there the node at the cursor tells.
    return !text && !HEREDOC.test(sign.name);
  });
  if (!last) return false;
  const text = before.slice(last.index + last[0].length - 1);
  return !new RegExp(`\\n[ \\t]*${last[2]}(?![\\p{L}\\p{N}_])`, "u").test(text);
}

/**
 * Whether the cursor is in a comment or raw string not closed yet, which several grammars read as
 * code: by the last sign that opens one, when the grammar reads it as an operator or an error.
 */
function inOpenText(
  state: EditorState,
  pos: number,
  language: string,
): "comment" | "string" | null {
  const start = Math.max(0, pos - QUOTE_REACH);
  const before = state.sliceDoc(start, pos);
  const at = (index: number) => treeTo(state, pos).cursorAt(start + index, 1).node;
  const tokens = state.languageDataAt<{ block?: { open: string } }>("commentTokens", pos)[0];
  const comment = tokens?.block?.open === "/*" ? before.lastIndexOf("/*") : -1;
  if (comment >= 0 && !before.includes("*/", comment + 2)) {
    const sign = at(comment);
    if (sign.type.isError || hasTag(sign, t.operator)) return "comment";
  }
  if (language === "php" && inOpenHeredoc(before, at)) return "string";
  const quote = before.lastIndexOf("`");
  return quote >= 0 && at(quote).type.isError ? "string" : null;
}

/**
 * Whether the cursor is in a string: by its color, by the node of a heredoc, which has none, or
 * after a quote that is not closed yet. Several grammars read what follows such a quote as code and
 * mark the quote as an error, which tells it from an apostrophe of the language (Rust's lifetimes).
 */
function inString(state: EditorState, node: Node, pos: number): boolean {
  if (hasTag(node, t.string) || node.name === "Cdata") return true;
  // A heredoc of PHP is one node, also where it uses a variable, which in a string is code. With a
  // single quote in its first line, or a backslash before it, the sign is text.
  if (HEREDOC.test(node.name)) {
    if (/^<<<[ \t]*'/.test(state.sliceDoc(node.from, node.from + NEAR))) return true;
    const near = state.sliceDoc(Math.max(node.from, pos - NEAR), pos);
    return !/(?<!\\)(?:\\\\)*\$(?:[\p{L}_][\p{L}\p{N}_]*)?$/u.test(near);
  }
  const line = state.doc.lineAt(pos);
  const start = Math.max(line.from, pos - QUOTE_REACH);
  const before = state.sliceDoc(start, pos);
  let open = -1;
  for (let i = 0; i < before.length; i++) {
    const char = before[i]!;
    if (char === "\\") i++;
    else if (open >= 0) open = char === before[open] ? -1 : open;
    else if (char === '"' || char === "'") open = i;
  }
  // By a cursor, which leaves the place of `nodeBefore` as it is.
  return open >= 0 && treeTo(state, pos).cursorAt(start + open, 1).type.isError;
}

/** Languages whose grammar reads as code a name used with `$` in a string, declared without it. */
const IN_STRINGS = new Set(["dart", "groovy", "kotlin", "scala", "julia"]);

/** Whether the name at the cursor follows a `$` in a string. */
function afterString(state: EditorState, pos: number): boolean {
  const start = Math.max(0, pos - NEAR);
  const before = state.sliceDoc(start, pos);
  const sign = before.search(/\$[\p{L}\p{N}_]*$/u);
  if (sign < 0) return false;
  // Back over the uses and blanks before it, which some of these grammars leave without a color.
  const text = before
    .slice(0, sign)
    .replace(/\$\{[^{}]*\}|\$[\p{L}\p{N}_]+(?:\.[\p{L}_][\p{L}\p{N}_]*)*\.?/gu, (use) =>
      " ".repeat(use.length),
    )
    .trimEnd();
  return hasTag(treeTo(state, pos).cursorAt(start + text.length, -1).node, t.string);
}

/** Of the names before and after the cursor, in the document's order, the nearest, each once. */
function nearest(before: readonly string[], after: readonly string[]): string[] {
  const names = new Set<string>();
  const most = Math.max(before.length, after.length);
  for (let i = 0; i < most && names.size < MAX_WORDS; i++) {
    if (i < before.length) names.add(before[before.length - 1 - i]!);
    if (i < after.length && names.size < MAX_WORDS) names.add(after[i]!);
  }
  return [...names];
}

/**
 * How a word starts and goes on. Where a dash is a letter, a `$` only starts a word: `$a-$b` is two
 * variables.
 */
function lettersOf(dash: boolean, dollar: boolean) {
  if (dash) return { first: `${dollar ? "\\$?" : ""}[\\p{L}_]`, more: "[\\p{L}\\p{N}_]" };
  const sign = dollar ? "$" : "";
  return { first: `[\\p{L}_${sign}]`, more: `[\\p{L}\\p{N}_${sign}]` };
}

/** The words within reach of the cursor, the nearest first, without the one being typed. */
export function wordsAround(
  state: EditorState,
  from: number,
  to: number,
  dash: boolean,
  dollar = true,
): string[] {
  const { first, more } = lettersOf(dash, dollar);
  const pattern = new RegExp(`${first}${more}*${dash ? `(?:-+${more}+)*` : ""}`, "gu");
  const start = Math.max(0, from - WORDS_REACH);
  const end = Math.min(state.doc.length, to + WORDS_REACH);
  const text = state.sliceDoc(start, end);
  const before: string[] = [];
  const after: string[] = [];
  for (const m of text.matchAll(pattern)) {
    const word = m[0];
    const at = start + m.index;
    // Nor those at the other cursors, which grow with it.
    if (at <= to && at + word.length >= from) continue;
    if (typedIn(state, at, at + word.length)) continue;
    // The window may cut the word at each of its ends.
    if ((m.index === 0 && start > 0) || (at + word.length === end && end < state.doc.length)) {
      continue;
    }
    if (word.length >= 2 && word.length <= 64) (at < from ? before : after).push(word);
  }
  return nearest(before, after);
}

/** Whether a cursor, of one or more, is in the range: what it holds is being typed. */
function typedIn(state: EditorState, from: number, to: number): boolean {
  // The ranges are in order, and there may be thousands.
  const { ranges } = state.selection;
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (ranges[middle]!.head < from) low = middle + 1;
    else high = middle;
  }
  return low < ranges.length && ranges[low]!.head <= to;
}

/** The names of the document's nodes called `name`, without those being typed. */
function namesOf(state: EditorState, name: string): string[] {
  const names = new Set<string>();
  treeTo(state, state.selection.main.head).iterate({
    enter(node) {
      if (names.size >= MAX_WORDS) return false;
      if (node.name === name && !typedIn(state, node.from, node.to)) {
        names.add(state.sliceDoc(node.from, node.to));
      }
      return undefined;
    },
  });
  return [...names];
}

interface Symbols {
  from: number;
  /** Read only when the list is to be shown. */
  options: () => Suggestion[];
  /** What the typed text may hold while the list stays. */
  valid: RegExp;
  /** The list also shows by itself with nothing typed (the tag to close). */
  eager?: boolean;
}

const symbol = (label: string, type: string): Suggestion => ({
  label,
  type,
  source: "symbol",
  boost: BOOST.symbol,
});

/** The quotes of a piece of JSON that are not escaped, by their places. */
function quotesOf(text: string): number[] {
  const quotes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] === "\\") i++;
    else if (text[i] === '"') quotes.push(i);
  }
  return quotes;
}

type JsonPlace =
  /** In a string where a key goes; `from` is after its first quote. */
  | { kind: "key"; from: number }
  /** Outside strings, where a value goes. */
  | { kind: "value" }
  /** In the string of a value: words, when asked for. None: nothing to complete. */
  | { kind: "string" | "none" };

/**
 * What goes at the cursor of a JSON document. A string stays on its line, so an odd number of
 * quotes before the cursor means inside one. The bracket, comma or colon before it says the rest.
 */
function jsonPlace(context: CompletionContext): JsonPlace {
  const { state, pos } = context;
  const line = state.doc.lineAt(pos);
  if (pos - line.from > LINE_REACH) return { kind: "none" };
  const quotes = quotesOf(state.sliceDoc(line.from, pos));
  const inside = quotes.length % 2 === 1;
  const start = inside
    ? line.from + quotes[quotes.length - 1]!
    : (context.matchBefore(/[\p{L}\p{N}_$]+/u)?.from ?? pos);
  const reach = Math.max(0, start - NEAR);
  const before = state.sliceDoc(reach, start).trimEnd();
  const sign = before.at(-1);
  let object = sign === "{";
  // After a comma, or in a string right after a value, whose comma is still to be written, the
  // object or list around says what goes here.
  if (sign === "," || (inside && /[\p{L}\p{N}"\]}]/u.test(sign ?? ""))) {
    const end = reach + before.length;
    let holder: Node | null = treeTo(state, pos).resolveInner(end - 1, 1);
    if (holder.name === "PropertyName") return { kind: "string" };
    const around = (n: Node) => (n.name === "Object" || n.name === "Array") && n.to > end;
    while (holder && !around(holder)) holder = holder.parent;
    object = holder?.name === "Object";
    if (!holder) return { kind: inside ? "string" : "none" };
  }
  if (inside) return object ? { kind: "key", from: start + 1 } : { kind: "string" };
  const value = !object && (sign === ":" || sign === "[" || sign === ",");
  return { kind: value ? "value" : "none" };
}

/** The keys in a piece of JSON that starts and ends outside strings, read once, line by line. */
function keysIn(state: EditorState, from: number, to: number): string[] {
  const keys: string[] = [];
  let at = from;
  for (const line of state.sliceDoc(from, to).split("\n")) {
    const quotes = quotesOf(line);
    for (let i = 0; i + 1 < quotes.length; i += 2) {
      const [open, close] = [quotes[i]! + 1, quotes[i + 1]!];
      let next = close + 1;
      while (line[next] === " " || line[next] === "\t") next++;
      if (line[next] !== ":" || open === close || close - open > MAX_KEY) continue;
      if (typedIn(state, at + open, at + close)) continue;
      keys.push(line.slice(open, close));
    }
    at += line.length + 1;
  }
  return keys;
}

/** The keys of the JSON document, for the one whose first quote is just before `from`. */
function jsonKeys(state: EditorState, from: number, pos: number): Symbols {
  const options = () => {
    const before = keysIn(state, Math.max(0, from - 1 - KEYS_REACH), from - 1);
    // After the cursor: from the end of this string when it has one, which the quotes left tell.
    const line = state.doc.lineAt(pos);
    const left = quotesOf(state.sliceDoc(pos, Math.min(line.to, pos + LINE_REACH)));
    const rest = left.length % 2 === 1 ? pos + left[0]! + 1 : pos;
    const after = keysIn(state, rest, Math.min(state.doc.length, rest + KEYS_REACH));
    return nearest(before, after).map((key) => symbol(key, "property"));
  };
  return { from, options, valid: /^[^"\\]*$/ };
}

/** The tags and attributes the XML document already uses, and the tag to close. */
function xmlNames(context: CompletionContext, node: Node): Symbols | null {
  const { state, pos } = context;
  if (ancestor(node, "Comment", "Cdata", "ProcessingInst", "DoctypeDecl")) return null;
  const typed = context.matchBefore(/[\p{L}_:][\p{L}\p{N}_:.-]*/u);
  const from = typed?.from ?? pos;
  const valid = /^[\p{L}\p{N}_:.-]*$/u;
  if (state.sliceDoc(from - 2, from) === "</") {
    for (let n: Node | null = node; n; n = n.parent) {
      if (n.name !== "Element" || n.getChild("CloseTag")) continue;
      const tag = n.getChild("OpenTag")?.getChild("TagName");
      if (!tag || tag.from >= from - 2) continue;
      const name = state.sliceDoc(tag.from, tag.to);
      return { from, options: () => [symbol(name, "type")], valid, eager: true };
    }
    return { from, options: () => [], valid };
  }
  if (state.sliceDoc(from - 1, from) === "<") {
    const options = () => namesOf(state, "TagName").map((name) => symbol(name, "type"));
    return { from, options, valid };
  }
  if (!ancestor(node, "OpenTag", "SelfClosingTag") || hasTag(node, t.attributeValue)) return null;
  const options = () => namesOf(state, "AttributeName").map((n) => symbol(n, "property"));
  return { from, options, valid };
}

/** What follows the colon of `@page`, which the package does not know. */
const PAGES: readonly Completion[] = ["first", "left", "right", "blank"].map((label) => ({
  label,
  type: "class",
}));

/** A package's option as one of ours: only its name is taken. */
const symbolOf = ({ label, type, boost }: Completion): Suggestion => ({
  label,
  type: type ?? "property",
  source: "symbol",
  boost: BOOST.symbol + (boost ?? 0),
});

/**
 * The properties or values that go at a word of a style sheet, where the text tells: until its
 * semicolon is typed, the grammar reads `color: re` and the next line as a selector. Null: ask it.
 */
function cssPlace(
  setup: CompletionSetup,
  state: EditorState,
  node: Node,
  from: number,
  attribute: string | null,
): readonly Completion[] | null {
  if (!setup.names) return null;
  const { properties, values, pseudo } = setup.names;
  const lines = setup.language === "sass";
  const style = attribute === null ? null : plain(attribute, false);
  const text =
    style === null
      ? declarationBefore(state, node, from, setup.language)
      : style.slice(style.lastIndexOf(";") + 1);
  if (/^\s*@page(?![\w-]).*:$/is.test(text)) return PAGES;
  const [, name, after] = /^\s*([$@]?[\w-]+)\s*:(\s?)/.exec(text) ?? [];
  if (name === undefined) return style !== null ? properties : null;
  // A pseudo-class never has a space before it. The engine does not know every property.
  const lower = name.toLowerCase();
  const known = /^(?:[$@]|--)/.test(name) || properties.some((o) => o.label === lower);
  if (known || after !== "" || style !== null) return values;
  // The grammar of indented Sass reads `a:hover` as a declaration.
  return lines && TAGS.has(lower) ? pseudo : null;
}

/**
 * What a package's source gives, asked as if by hand: when to show is decided here. Only the names
 * are taken: some packages also write a colon, a bracket or quotes after them.
 */
function fromPackage(source: CompletionSource, context: CompletionContext): Symbols | null {
  const result = source(new CompletionContext(context.state, context.pos, true, context.view));
  if (!result || result instanceof Promise || result.options.length === 0) return null;
  // In the middle of a name the package lists that same name: chosen, it would double its end.
  const { state, pos } = context;
  const rest = restOfName(state, pos);
  const whole = state.sliceDoc(result.from, pos) + rest;
  const own = (o: Completion) => rest !== "" && o.type === "variable" && o.label === whole;
  return {
    from: result.from,
    options: () => result.options.filter((o) => !own(o)).map(symbolOf),
    valid: result.validFor instanceof RegExp ? result.validFor : /^[\w-]*$/,
  };
}

/** Upper case when what is typed is: the languages that ignore case keep the user's habit. */
const inCapitals = (typed: string) =>
  typed !== "" && /\p{Lu}/u.test(typed) && typed === typed.toUpperCase();

interface Offer {
  options: readonly Suggestion[];
  from: number;
  valid: RegExp;
  ignoreCase: boolean;
  /** Asked for by hand: also what only contains the letters typed. */
  explicit: boolean;
  /** The options in the order for a typed text, made once (F11). */
  shortest?: readonly Suggestion[];
  /** Words that are finished although the list leaves them out. */
  finished?: (typed: string) => boolean;
  /**
   * After a `#` in a style sheet: no list by itself for what may be a hex color. Whether a color or
   * an id goes there cannot be told everywhere, and a color must not become a word.
   */
  color?: boolean;
}

/**
 * The shortest first, as decided by the owner: a choice goes on to the nearest word, and one more
 * letter asks again for the longer ones, like Tab on the folders in a shell. Between two of the
 * same length, the source says. The numbers stay in what the package allows, from -99 to 99.
 */
const byLength = (options: readonly Suggestion[]): Suggestion[] =>
  options.map((o) => ({
    ...o,
    boost: 90 - 2.5 * Math.min(o.label.length, 70) + (o.boost ?? 0) / 5,
  }));

/**
 * The list for a typed text, or null when nothing is to be offered. By itself the list only makes
 * a word longer: it has what begins with the text and goes on, and it closes when the text is a
 * word it knows, in any case where the language ignores it. So Tab after `do`, `pass` or a name
 * of the file does not write `done`, `password` or the name in other capitals (THINK 3). It
 * comes back if the word goes on. Asked for by hand, it has all but the word itself.
 */
function resultOf(offer: Offer, typed: string, first = true): CompletionResult | null {
  const lower = typed.toLowerCase();
  const alike = (o: Suggestion) => o.label.toLowerCase() === lower;
  const known =
    offer.options.some((o) => o.label === typed || (offer.ignoreCase && alike(o))) ||
    offer.finished?.(typed) === true;
  if (known && !(offer.explicit && first)) return null;
  if (offer.color && !offer.explicit && /^[\da-f]{0,8}$/i.test(typed)) return null;
  const capitals = inCapitals(typed);
  const options = typed === "" ? offer.options : (offer.shortest ??= byLength(offer.options));
  const left = options.filter((o) => {
    if (o.capitals !== undefined && o.capitals !== capitals) return false;
    if (offer.explicit) return o.label !== typed;
    return o.label.length > typed.length && o.label.toLowerCase().startsWith(lower);
  });
  if (left.length === 0) return null;
  return {
    from: offer.from,
    options: left,
    update: (_current, from, _to, context) => {
      const now = context.state.sliceDoc(from, context.pos);
      return offer.valid.test(now) ? resultOf({ ...offer, from }, now, false) : null;
    },
  };
}

/** The suggestions with the name of their kind; made once, so that a choice is kept (F11). */
const named = (options: Iterable<Suggestion>): Suggestion[] =>
  Array.from(options, (option) => ({ ...option, detail: text(`completion.${option.source}`) }));

/**
 * What a name of a style sheet is made of, as its grammar reads it: with signs and escapes. An
 * escape has one reading only: with two, a name full of them would stop the editor.
 */
const NAME = String.raw`(?:[\w\u{A1}-\u{10FFFF}-]|\\(?:(?:[\da-fA-F]{6}|[\da-fA-F]{1,5}(?![\da-fA-F]))[ \t\r\n\f]?|[^\da-fA-F\n]))*`;
/** A variable of CSS (not the `--` inside a name), Sass or Less, or an at-rule. */
const SIGNED = String.raw`(?:(?<![\w\u{A1}-\u{10FFFF}-])--|\$|@\{?)${NAME}`;
const SIGN = /^(?:--|\$|@\{?)/;

/** The part of a name of a style sheet that is after the cursor. */
const restOfName = (state: EditorState, pos: number) =>
  new RegExp(`^${NAME}`, "u").exec(state.sliceDoc(pos, pos + NEAR))![0];

const CSS_RULES =
  "charset color-profile container counter-style font-face font-feature-values font-palette-values import keyframes layer media namespace page position-try property scope starting-style supports view-transition";
const SASS_RULES =
  "at-root content debug each else error extend for forward function if include mixin return use warn while";
const rules = (names: string) => names.split(" ").map((name) => `@${name}`);

/**
 * The tags, which begin a rule inside another in a style sheet: finished words, so that the
 * list closes after `li` and does not go on to `lighting-color`. They are not offered, since a value may go there too.
 */
const TAGS = new Set(
  (
    "a abbr address area article aside audio b base bdi bdo blockquote body br button canvas " +
    "caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed " +
    "fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i " +
    "iframe img input ins kbd label legend li link main map mark menu meta meter nav object ol " +
    "optgroup option output p picture pre progress q rp rt ruby s samp script search section " +
    "select slot small source span strong style sub summary sup svg table tbody td template " +
    "textarea tfoot th thead time title tr track u ul var video wbr"
  ).split(" "),
);

/** The values of the standard that begin a longer word of the lists and that no list has. */
const STYLE_VALUES = (
  "active add after alpha alt back block-step box box-decoration butt cap ch close current " +
  "dark dot ex field flow font footnote fr hanging high image in inactive lab light line list " +
  "low max min not open or out over pad paint pause pi plus plus-l point preserve print " +
  "punctuation rad rest self shape skip-white slider speech spring tab tb text text-underline " +
  "under unicode upper view -webkit-background"
).split(" ");

/** The names within reach that begin with `sign`, without those being typed. */
function signedNames(state: EditorState, sign: string): Set<string> {
  const before: string[] = [];
  const after: string[] = [];
  const { head } = state.selection.main;
  const start = Math.max(0, head - KEYS_REACH);
  const end = Math.min(state.doc.length, head + KEYS_REACH);
  for (const m of state.sliceDoc(start, end).matchAll(new RegExp(SIGNED, "gu"))) {
    const at = start + m.index;
    // The reach may cut the name at each of its ends.
    if ((m.index === 0 && start > 0) || (at + m[0].length === end && end < state.doc.length))
      continue;
    const own = SIGN.exec(m[0])![0];
    const bare = m[0].slice(own.length).trimEnd();
    // Less writes `@name` also as `@{name}`. A dash at the end: the start of a name put together.
    if (own[0] !== sign[0] || bare === "" || bare.endsWith("-")) continue;
    if (typedIn(state, at, at + m[0].length)) continue;
    (at < head ? before : after).push(sign === "@{" ? bare : sign + bare);
  }
  return new Set(nearest(before, after));
}

/** Whether the node is right inside the parentheses of `var()`, as the package of CSS tells it. */
function inVar(state: EditorState, node: Node): boolean {
  const list = node.name === "(" || node.type.isError ? node.parent : node;
  const callee = list?.name === "ArgList" ? list.parent?.firstChild : null;
  return callee?.name === "Callee" && state.sliceDoc(callee.from, callee.to) === "var";
}

/**
 * The names for a variable or an at-rule being written in a style sheet, null elsewhere. The CSS
 * package is not asked: it knows only some of the variables, and answers for another place when the
 * sign has nothing after it. In CSS and Sass an `@` starts a rule; in Less also a variable.
 */
function signedPlace(context: CompletionContext, node: Node, language: string): Symbols | null {
  const { state, pos } = context;
  // In `var()` also before the two dashes are there: the package would read the whole tree.
  const match =
    context.matchBefore(new RegExp(SIGNED, "u")) ??
    (inVar(state, node) ? context.matchBefore(/(?<![\w-])-?/u) : null);
  if (!match) return null;
  const sign = SIGN.exec(match.text)?.[0] ?? "--";
  const variable = sign !== "@" || language === "less";
  const from = sign === "@{" ? match.from + sign.length : match.from;
  const options = () => {
    const names = variable ? signedNames(state, sign) : new Set<string>();
    // In the middle of a name, that same name would double its end.
    const rest = restOfName(state, pos);
    if (rest !== "") names.delete(state.sliceDoc(from, pos) + rest);
    const variables = [...names].map((name) => symbol(name, "variable"));
    if (sign !== "@") return variables;
    const sass = /^s[ac]ss$/.test(language) ? rules(SASS_RULES) : [];
    const known = [...rules(CSS_RULES), ...sass].filter((rule) => !names.has(rule));
    return [...variables, ...known.map((rule) => symbol(rule, "keyword"))];
  };
  return { from, options, valid: new RegExp(`^(?:--?|[$@])?${NAME}$`, "u") };
}

/** The suggestions at the cursor; `explicit` when/** The suggestions at the cursor; `explicit` when they were asked for by hand. */
export function suggest(
  setup: CompletionSetup,
  context: CompletionContext,
  explicit = context.explicit,
): CompletionResult | null {
  const { state, pos } = context;
  if (state.readOnly || !suggestionsOn(setup.language)) return null;
  const node = nodeBefore(state, pos);
  const attribute = setup.html ? styleAttribute(state, node, pos) : null;
  const place =
    attribute === null
      ? placeOf(setup, state, node)
      : { keywords: setup.style, css: setup.css, html: null, text: false };

  const json = setup.structure === "json" ? jsonPlace(context) : null;
  if (json?.kind === "none") return null;
  const structure =
    json?.kind === "key"
      ? jsonKeys(state, json.from, pos)
      : setup.structure === "xml"
        ? xmlNames(context, node)
        : null;
  const open =
    json || setup.prose || attribute !== null ? null : inOpenText(state, pos, setup.language);
  const comment = hasTag(node, t.comment) || open === "comment";
  const string = () =>
    open === "string" ||
    (attribute === null ? inString(state, node, pos) : inStyleString(attribute));
  const quiet = comment || (json ? json.kind === "string" : string());
  const show = (found: Symbols) => {
    if (!explicit && !found.eager && pos - found.from < MIN_TYPED) return null;
    const { from, valid } = found;
    const options = named(found.options());
    const offer = { options, from, valid, ignoreCase: false, explicit };
    return resultOf(offer, state.sliceDoc(from, pos));
  };

  // Keys and names have a place of their own: nothing else belongs there.
  if (structure) return show(structure);
  const tags = place.html && !comment ? fromPackage(place.html, context) : null;
  if (tags) return show(tags);

  if (!explicit && (quiet || setup.prose || place.text)) return null;
  const signed = place.css && !quiet ? signedPlace(context, node, setup.language) : null;
  if (signed) return show(signed);
  const list = quiet ? null : place.keywords;
  const dash = place.css !== null || (list?.words.some((word) => word.includes("-")) ?? false);
  // In a string the `$` starts a use of the name, in the languages that have it there.
  const used = setup.sigil || (IN_STRINGS.has(setup.language) && afterString(state, pos));
  const dollar = !used && (json !== null || comment || !quiet);
  const { more } = lettersOf(dash, dollar);
  const word = dash
    ? `(?:${dollar ? "\\$?" : ""}(?:${more}|-)+${dollar ? "|\\$" : ""})`
    : `${more}+`;
  const match = context.matchBefore(new RegExp(word, "u"));
  if (match && /^\p{N}/u.test(match.text)) return null;
  const from = match?.from ?? pos;
  const typed = match?.text ?? "";
  const style = place.css !== null || setup.language === "stylus";
  const color = style && state.sliceDoc(from - 1, from) === "#";
  if (!explicit && typed.length < MIN_TYPED) return null;
  // After the variables: for one, the package of CSS reads the whole tree, seconds in a long file.
  const told = place.css && !quiet ? cssPlace(setup, state, node, from, attribute) : null;
  let symbols: Symbols | null = null;
  if (told) symbols = { from, options: () => told.map(symbolOf), valid: /^[\w-]*$/ };
  else if (place.css && !quiet) symbols = fromPackage(place.css, context);
  if (symbols && told === PAGES) return show(symbols);
  // The package may answer for the empty place after a word it does not know, or for its last
  // letters only (Less reads `#feedb` as a color and a tag): not for the word.
  if (symbols && match && symbols.from > match.from) symbols = null;
  // It may also read the start of the name in its own way.
  if (symbols && symbols.from !== from) return show(symbols);

  const ignoreCase = list?.ignoreCase ?? false;
  const words = new Set([...(list?.words ?? []), ...(style && !quiet ? STYLE_VALUES : [])]);
  const merged = new Map<string, Suggestion>();
  // The keywords of a language that ignores case, by their lower case.
  const caseless = new Map<string, Suggestion[]>();
  const add = (option: Suggestion) => {
    // The same word from two sources: the kind of the first, the higher place of the two.
    const same = merged.get(option.label);
    const present = caseless.get(option.label.toLowerCase()) ?? (same ? [same] : []);
    if (present.length === 0) merged.set(option.label, option);
    for (const o of present) o.boost = Math.max(o.boost ?? 0, option.boost ?? 0);
  };
  for (const option of quiet ? [] : (symbols?.options() ?? [])) add({ ...option });
  // After a dot comes a member of something, never a keyword.
  const prefix = state.sliceDoc(Math.max(0, from - 2), from);
  const member = /[\p{L}\p{N}_$)\]]\.$/u.test(prefix) || (setup.sigil && /\$\{?$/.test(prefix));
  for (const word of member ? [] : words) {
    const keyword = { type: "keyword", source: "keyword", boost: BOOST.keyword } as const;
    if (!ignoreCase) add({ label: word, ...keyword });
    else {
      // Both forms: the list shows the one that goes with what is typed.
      const forms: Suggestion[] = [
        { label: word, ...keyword, capitals: false },
        { label: word.toUpperCase(), ...keyword, capitals: true },
      ];
      for (const form of forms) merged.set(form.label, form);
      caseless.set(word, forms);
    }
  }
  for (const label of json?.kind === "value" ? [] : wordsAround(state, from, pos, dash, dollar)) {
    add({ label, type: "text", source: "word", boost: BOOST.word });
  }
  if (setup.learned && json?.kind !== "value" && learnedOn(setup.language)) {
    const before = state.sliceDoc(Math.max(state.doc.lineAt(from).from, from - NEAR), from);
    const previous = before.match(/[\p{L}_$][\p{L}\p{N}_$]*/gu)?.at(-1) ?? null;
    const next = new Set(previous ? setup.learned.following(setup.language, previous) : []);
    for (const label of setup.learned.suggest(setup.language, typed, previous, MAX_WORDS)) {
      const boost = next.has(label) ? BOOST.next : BOOST.learned;
      add({ label, type: "text", source: "learned", boost });
    }
  }
  const valid = new RegExp(`^(?:${word})?$`, "u");
  const options = named(merged.values());
  // Keywords after a dot, and the learned words, which `suggest` gives without the one typed.
  const keywords = new Set(words);
  const { language } = setup;
  const learned = learnedOn(language) ? setup.learned : null;
  const finished = (word: string) =>
    keywords.has(ignoreCase ? word.toLowerCase() : word) ||
    (style && TAGS.has(word)) ||
    learned?.knows(language, word) === true;
  return resultOf({ options, from, valid, ignoreCase, explicit, finished, color }, typed);
}

const lists = import.meta.glob<KeywordList>("./keywords/*.json", { import: "default" });

/** The keyword list of a loader key, or null when it has none. */
async function listOf(key: string | null): Promise<KeywordList | null> {
  const load = key === null ? undefined : lists[`./keywords/${keywordFile(key)}`];
  return load ? await load() : null;
}

/**
 * JSON5 and JSONiq have the highlighter of JSON, but not its grammar, which does not know their
 * comments and strings: they get words, and only when asked for.
 */
const OTHER_JSON = new Set(["json5", "jsoniq"]);
const MARKUP = new Set(["htmlmixed", "htmlembedded", "vue"]);

/** Where a variable is declared without the `$` it is used with; so too without a highlighter. */
const SIGIL = new Set(["shell", "perl", "tcl", "dockerfile"]);

/** The names the CSS package has, read from it at three plain places. */
async function cssNames() {
  const { cssCompletionSource, cssLanguage } = await import("@codemirror/lang-css");
  const read = (doc: string, pos: number): readonly Completion[] => {
    const state = EditorState.create({ doc, extensions: [cssLanguage] });
    const result = cssCompletionSource(new CompletionContext(state, pos, true));
    return result && !(result instanceof Promise) ? result.options : [];
  };
  return { properties: read("a{b}", 3), values: read("a{b:c}", 5), pseudo: read("a:b{}", 3) };
}

/** Loads what a language completes with; `key` is its highlighter's, null without one. */
export async function loadSetup(
  info: Pick<LanguageInfo, "id" | "type">,
  key: string | null,
  learned: LearnedWords | null,
): Promise<CompletionSetup> {
  const [mode = "", mime = ""] = key?.split(" ") ?? [];
  const markup = MARKUP.has(mode);
  const none = Promise.resolve(null);
  const [keywords, script, typescript, style, css, html, names] = await Promise.all([
    listOf(key),
    markup ? listOf("javascript text/javascript") : none,
    markup ? listOf("javascript application/typescript") : none,
    markup ? listOf("css text/css") : none,
    mime === "text/x-less"
      ? import("@codemirror/lang-less").then((m) => m.lessCompletionSource)
      : mime === "text/x-scss" || mime === "text/x-sass"
        ? import("@codemirror/lang-sass").then((m) => m.sassCompletionSource)
        : mode === "css" || markup
          ? import("@codemirror/lang-css").then((m) => m.cssCompletionSource)
          : none,
    markup ? import("@codemirror/lang-html").then((m) => m.htmlCompletionSource) : none,
    markup || mode === "css" || mode === "sass" ? cssNames() : none,
  ]);
  const structure =
    mode === "xml"
      ? "xml"
      : mode === "javascript" && mime.endsWith("json") && !OTHER_JSON.has(info.id)
        ? "json"
        : null;
  // Without a highlighter comments and strings cannot be told from code.
  const prose = info.type === "prose" || OTHER_JSON.has(info.id) || key === null;
  return {
    language: info.id,
    prose,
    keywords,
    script,
    typescript,
    style,
    css,
    html,
    names,
    sigil: SIGIL.has(mode) || key === null,
    structure,
    learned,
  };
}

/** The list was asked for by hand and the request has not been made yet. */
let asked = false;

/** Asks for the list by hand (Trigger Suggest). */
export function askForList(view: EditorView): void {
  // A choice would take the place of what is selected: the cursor goes before it.
  const { ranges, mainIndex } = view.state.selection;
  if (ranges.some((range) => !range.empty)) {
    const cursors = ranges.map((range) => EditorSelection.cursor(range.from));
    view.dispatch({ selection: EditorSelection.create(cursors, mainIndex) });
  }
  asked = startCompletion(view);
}

/**
 * Whether a request is the one made by hand: the first after Trigger Suggest, which the package
 * makes a moment later. It calls explicit also those that the typing makes after it, which follow
 * the rules of a list that comes by itself (review F24, F35).
 */
function byHand(context: CompletionContext): boolean {
  const first = context.explicit && asked;
  asked = false;
  return first;
}

/** A mark before each suggestion, in the color of what it is; the text after it names the kind. */
const mark = (sign: string, token: string) => ({
  color: `var(--wb-syntax-${token})`,
  opacity: "1",
  "&:after": { content: `"${sign}"` },
});

/** The list in the colors of the theme (THINK 7). */
const listTheme = EditorView.theme({
  ".cm-tooltip.cm-tooltip-autocomplete": {
    backgroundColor: "var(--wb-editor-bg)",
    color: "var(--wb-editor-text)",
    border: "1px solid var(--wb-border)",
    borderRadius: "4px",
    boxShadow: "0 4px 12px rgb(0 0 0 / 0.25)",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    fontFamily: "inherit",
    maxHeight: "14em",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "baseline",
    padding: "2px 8px 2px 6px",
    lineHeight: "1.4",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--wb-selection-bg)",
    color: "var(--wb-editor-text)",
  },
  ".cm-completionLabel": { overflow: "hidden", textOverflow: "ellipsis" },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "bold" },
  ".cm-completionDetail": {
    marginLeft: "auto",
    paddingLeft: "2em",
    fontStyle: "normal",
    fontSize: "85%",
    color: "var(--wb-editor-muted)",
  },
  "li[aria-selected] .cm-completionDetail": { color: "var(--wb-editor-text)" },
  ".cm-completionIcon": { width: "1em", flex: "none", paddingRight: "0.6em" },
  ".cm-completionIcon-keyword": mark("K", "keyword"),
  ".cm-completionIcon-text": mark("a", "variable"),
  ".cm-completionIcon-property": mark("P", "property"),
  ".cm-completionIcon-type": mark("T", "tag"),
  ".cm-completionIcon-variable": mark("V", "variable"),
});

/** The editor's autocomplete for a setup; `accepted` is told of every suggestion taken. */
export function completionFor(
  setup: CompletionSetup,
  accepted: (source: SuggestionSource) => void,
): Extension {
  return [
    listTheme,
    autocompletion({
      override: [(context) => suggest(setup, context, byHand(context))],
      defaultKeymap: false,
    }),
    // Above the editor's own keys: each does nothing while the list is closed. Enter is not here, by
    // the owner's decision: it is always a new line, so it never changes what is written.
    Prec.highest(
      keymap.of([
        { key: "Tab", run: acceptCompletion },
        { key: "ArrowDown", run: moveCompletionSelection(true) },
        { key: "ArrowUp", run: moveCompletionSelection(false) },
        { key: "PageDown", run: moveCompletionSelection(true, "page") },
        { key: "PageUp", run: moveCompletionSelection(false, "page") },
      ]),
    ),
    // Esc closes the list and no more: the find box has its turn at the next one. Not a key binding,
    // whose stopPropagation would hold for every other use of Esc in the editor.
    Prec.highest(
      EditorView.domEventHandlers({
        keydown(event, view) {
          const modified = event.ctrlKey || event.altKey || event.metaKey || event.shiftKey;
          if (event.key !== "Escape" || modified) return false;
          // On the screen, also while the typing asks for a new one.
          const shown = view.dom.querySelector(".cm-tooltip-autocomplete") !== null;
          closeCompletion(view);
          if (shown) event.stopPropagation();
          return shown;
        },
      }),
    ),
    EditorView.updateListener.of((update) => {
      for (const tr of update.transactions) {
        const picked = tr.annotation(pickedCompletion) as Suggestion | undefined;
        if (picked) accepted(picked.source);
      }
    }),
  ];
}
