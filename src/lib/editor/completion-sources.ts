// What the autocomplete offers (m1-autocomplete-basic, THINK decisions 2 and 3): the keywords of the
// language at the cursor, the words of the file, the symbols of JSON, XML, HTML and CSS and the
// words learned from the user's corrections, merged into one list without repeats. Loaded on first
// use by completion.ts, with CodeMirror's autocomplete package.
import {
  acceptCompletion,
  autocompletion,
  closeCompletion,
  moveCompletionSelection,
  pickedCompletion,
  type Completion,
  CompletionContext,
  type CompletionResult,
  type CompletionSource,
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Extension, Prec } from "@codemirror/state";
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
}

/** The learned words the sources need (lib/languages, `learning`). */
export interface LearnedWords {
  suggest(language: string, prefix: string, previous?: string | null, limit?: number): string[];
  following(language: string, previous: string): string[];
}

/** What a document's language completes with. */
export interface CompletionSetup {
  /** Registry id, for the learned words. */
  language: string;
  /** Prose and plain text: suggestions only when asked for. */
  prose: boolean;
  /** Keywords of the language, and of the ones it holds (HTML, Vue). */
  keywords: KeywordList | null;
  script: KeywordList | null;
  typescript: KeywordList | null;
  style: KeywordList | null;
  /** The packages' own sources. */
  css: CompletionSource | null;
  html: CompletionSource | null;
  /** XML and JSON: their symbols come from the document. */
  structure: "json" | "xml" | null;
  learned: LearnedWords | null;
}

/** Typed characters before the list shows by itself. */
export const MIN_TYPED = 2;
/** Characters read on each side of the cursor for the words of the file. */
export const WORDS_REACH = 100_000;
/** Words, or symbols, taken from a document at most. */
export const MAX_WORDS = 5_000;
const MAX_LEARNED = 50;

/** The order between suggestions that match as well: the closer to the text, the higher. */
const BOOST = { next: 5, symbol: 4, word: 3, keyword: 2, learned: 1 } as const;

type Node = ReturnType<ReturnType<typeof syntaxTree>["resolveInner"]>;

function hasTag(node: Node, wanted: Tag): boolean {
  return getStyleTags(node)?.tags.some((tag) => tag.set.includes(wanted)) ?? false;
}

function ancestor(node: Node | null, ...names: string[]): Node | null {
  for (let n = node; n; n = n.parent) if (names.includes(n.name)) return n;
  return null;
}

/** The keywords and the package source that hold at `node`: HTML and Vue hold other languages. */
function placeOf(setup: CompletionSetup, state: EditorState, node: Node) {
  if (!setup.html) {
    // The HTML around the code of a PHP file, which its grammar reads as plain text.
    const text = ancestor(node, "TextInterpolation") !== null;
    return { keywords: text ? null : setup.keywords, css: setup.css, html: null, text };
  }
  for (let n: Node | null = node; n; n = n.parent) {
    if (n.name === "StyleSheet") {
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

/** The words within reach of the cursor, without the one being typed. */
export function wordsAround(state: EditorState, from: number, to: number, dash: boolean): string[] {
  const pattern = dash
    ? /[\p{L}_$][\p{L}\p{N}_$]*(?:-[\p{L}\p{N}_$]+)*/gu
    : /[\p{L}_$][\p{L}\p{N}_$]*/gu;
  const start = state.doc.lineAt(Math.max(0, from - WORDS_REACH)).from;
  const end = Math.min(state.doc.length, to + WORDS_REACH);
  const words = new Set<string>();
  for (const m of state.sliceDoc(start, end).matchAll(pattern)) {
    const at = start + m.index;
    if (at <= to && at + m[0].length >= from) continue;
    if (m[0].length < 2 || m[0].length > 64) continue;
    words.add(m[0]);
    if (words.size >= MAX_WORDS) break;
  }
  return [...words];
}

/** The names of the document's nodes called `name`, without the one that holds the cursor. */
function namesOf(state: EditorState, name: string, pos: number): Set<string> {
  const names = new Set<string>();
  syntaxTree(state).iterate({
    enter(node) {
      if (names.size >= MAX_WORDS) return false;
      if (node.name === name && !(node.from <= pos && node.to >= pos)) {
        names.add(state.sliceDoc(node.from, node.to));
      }
      return undefined;
    },
  });
  return names;
}

interface Symbols {
  from: number;
  options: Suggestion[];
  /** What the typed text may hold while the list stays. */
  valid: RegExp;
  /** The list also shows by itself with nothing typed (the tag to close). */
  eager?: boolean;
}

const symbol = (label: string, type: string, apply?: string, boost = 0): Suggestion => ({
  label,
  type,
  source: "symbol",
  boost: BOOST.symbol + boost,
  ...(apply === undefined ? {} : { apply }),
});

/** The keys of the JSON document, where a key is written, quoted or not yet. */
function jsonKeys(context: CompletionContext, node: Node): Symbols | null {
  const { state, pos } = context;
  let holder: Node | null = node;
  while (holder && !["Object", "Array", "Property"].includes(holder.name)) holder = holder.parent;
  const isKey = holder?.name === "Object" || node.name === "PropertyName";
  if (!isKey) return null;
  const line = state.doc.lineAt(pos);
  const before = line.text.slice(0, pos - line.from);
  const quoted = /"((?:[^"\\]|\\.)*)$/.exec(
    node.name === "PropertyName" ? state.sliceDoc(node.from, pos) : before,
  );
  // In an object, an even number of quotes before the cursor means that none is open.
  const open = node.name === "PropertyName" || (before.match(/(?<!\\)"/g)?.length ?? 0) % 2 === 1;
  const typed = open && quoted ? quoted[1]! : (/[\p{L}\p{N}_$-]*$/u.exec(before)?.[0] ?? "");
  const closed = state.sliceDoc(pos, pos + 1) === '"';
  const options = [...namesOf(state, "PropertyName", pos)]
    .map((name) => name.slice(1, -1))
    .filter((name) => name !== "")
    .map((name) => symbol(name, "property", open ? (closed ? name : `${name}"`) : `"${name}"`));
  return { from: pos - typed.length, options, valid: /^[^"\\]*$/ };
}

/** The tags and attributes the XML document already uses, and the tag to close. */
function xmlNames(context: CompletionContext, node: Node): Symbols | null {
  const { state, pos } = context;
  const typed = context.matchBefore(/[\p{L}_:][\p{L}\p{N}_:.-]*/u);
  const from = typed?.from ?? pos;
  const valid = /^[\p{L}\p{N}_:.-]*$/u;
  if (state.sliceDoc(from - 2, from) === "</") {
    for (let n: Node | null = node; n; n = n.parent) {
      if (n.name !== "Element" || n.getChild("CloseTag")) continue;
      const tag = n.getChild("OpenTag")?.getChild("TagName");
      if (!tag || tag.from >= from - 2) continue;
      const name = state.sliceDoc(tag.from, tag.to);
      const end = state.sliceDoc(pos, pos + 1) === ">" ? "" : ">";
      return { from, options: [symbol(name, "type", name + end)], valid, eager: true };
    }
    return { from, options: [], valid };
  }
  if (state.sliceDoc(from - 1, from) === "<") {
    const options = [...namesOf(state, "TagName", pos)].map((name) => symbol(name, "type"));
    return { from, options, valid };
  }
  if (!ancestor(node, "OpenTag", "SelfClosingTag") || hasTag(node, t.attributeValue)) return null;
  const options = [...namesOf(state, "AttributeName", pos)].map((n) => symbol(n, "property"));
  return { from, options, valid };
}

/** What a package's source gives, asked as if by hand: when to show is decided here. */
function fromPackage(source: CompletionSource, context: CompletionContext): Symbols | null {
  const result = source(new CompletionContext(context.state, context.pos, true, context.view));
  if (!result || result instanceof Promise || result.options.length === 0) return null;
  return {
    from: result.from,
    options: result.options.map((option) => ({
      ...option,
      source: "symbol",
      boost: BOOST.symbol + (option.boost ?? 0),
    })),
    valid: result.validFor instanceof RegExp ? result.validFor : /^[\w-]*$/,
  };
}

/** Upper case when what is typed is: the languages that ignore case keep the user's habit. */
const inCapitals = (typed: string) =>
  typed !== "" && /\p{Lu}/u.test(typed) && typed === typed.toUpperCase();

/**
 * The list for a typed text, or null when nothing is left to offer: a word already complete is not
 * offered, so that Enter goes to a new line (THINK 3).
 */
function resultOf(
  options: readonly Suggestion[],
  from: number,
  typed: string,
  valid: RegExp,
  ignoreCase: boolean,
): CompletionResult | null {
  const same = (label: string) =>
    ignoreCase ? label.toLowerCase() === typed.toLowerCase() : label === typed;
  const left = options
    .filter((option) => !same(option.label))
    .map((option) => ({ ...option, detail: text(`completion.${option.source}`) }));
  if (left.length === 0) return null;
  return {
    from,
    options: left,
    update: (_current, start, end, context) => {
      const now = context.state.sliceDoc(start, end);
      // New capitals ask for the other form of the keywords: a new request.
      if (!valid.test(now) || (ignoreCase && inCapitals(now) !== inCapitals(typed))) return null;
      return resultOf(options, start, now, valid, ignoreCase);
    },
  };
}

/** The suggestions at the cursor. */
export function suggest(
  setup: CompletionSetup,
  context: CompletionContext,
): CompletionResult | null {
  const { state, pos, explicit } = context;
  if (state.readOnly || !suggestionsOn(setup.language)) return null;
  const node = syntaxTree(state).resolveInner(pos, -1);
  const place = placeOf(setup, state, node);

  const structure =
    setup.structure === "json"
      ? jsonKeys(context, node)
      : setup.structure === "xml"
        ? xmlNames(context, node)
        : null;
  const comment = hasTag(node, t.comment);
  const quiet = comment || hasTag(node, t.string);
  const source = comment ? null : (place.html ?? place.css);
  const symbols = structure ?? (source ? fromPackage(source, context) : null);

  // Keys and names have a place of their own: nothing else belongs there.
  if (symbols && (structure || place.html)) {
    if (!explicit && !symbols.eager && pos - symbols.from < MIN_TYPED) return null;
    const typed = state.sliceDoc(symbols.from, pos);
    return resultOf(symbols.options, symbols.from, typed, symbols.valid, false);
  }

  if (!explicit && (quiet || setup.prose || place.text)) return null;
  const list = quiet ? null : place.keywords;
  const dash = place.css !== null || (list?.words.some((word) => word.includes("-")) ?? false);
  const match = context.matchBefore(dash ? /[\p{L}\p{N}_$-]+/u : /[\p{L}\p{N}_$]+/u);
  if (match && /^\p{N}/u.test(match.text)) return null;
  const from = match?.from ?? pos;
  const typed = match?.text ?? "";
  if (symbols && symbols.from !== from) {
    // A CSS variable or an at-rule: the package reads the start of the name in its own way.
    if (!explicit && pos - symbols.from < MIN_TYPED) return null;
    const text = state.sliceDoc(symbols.from, pos);
    return resultOf(symbols.options, symbols.from, text, symbols.valid, false);
  }
  if (!explicit && typed.length < MIN_TYPED) return null;

  const ignoreCase = list?.ignoreCase ?? false;
  const capitals = ignoreCase && inCapitals(typed);
  const merged = new Map<string, Suggestion>();
  const add = (option: Suggestion) => {
    const key = ignoreCase ? option.label.toLowerCase() : option.label;
    const present = merged.get(key);
    // The same word from two sources: the kind of the first, the higher place of the two.
    if (!present) merged.set(key, option);
    else if ((option.boost ?? 0) > (present.boost ?? 0)) present.boost = option.boost;
  };
  for (const option of quiet ? [] : (symbols?.options ?? [])) add({ ...option });
  // After a dot comes a member of something, never a keyword.
  const member = /[\p{L}\p{N}_$)\]]\.$/u.test(state.sliceDoc(Math.max(0, from - 2), from));
  for (const word of member ? [] : (list?.words ?? [])) {
    const label = capitals ? word.toUpperCase() : word;
    add({ label, type: "keyword", source: "keyword", boost: BOOST.keyword });
  }
  for (const label of wordsAround(state, from, pos, dash)) {
    add({ label, type: "text", source: "word", boost: BOOST.word });
  }
  if (setup.learned && learnedOn(setup.language)) {
    const line = state.doc.lineAt(from);
    const before = line.text.slice(0, from - line.from);
    const previous = /([\p{L}_$][\p{L}\p{N}_$]*)[^\p{L}\p{N}_$]*$/u.exec(before)?.[1] ?? null;
    const next = new Set(previous ? setup.learned.following(setup.language, previous) : []);
    for (const label of setup.learned.suggest(setup.language, typed, previous, MAX_LEARNED)) {
      const boost = next.has(label) ? BOOST.next : BOOST.learned;
      add({ label, type: "text", source: "learned", boost });
    }
  }
  const valid = dash ? /^[\p{L}\p{N}_$-]*$/u : /^[\p{L}\p{N}_$]*$/u;
  return resultOf([...merged.values()], from, typed, valid, ignoreCase);
}

const lists = import.meta.glob<KeywordList>("./keywords/*.json", { import: "default" });

/** The keyword list of a loader key, or null when it has none. */
async function listOf(key: string | null): Promise<KeywordList | null> {
  const load = key === null ? undefined : lists[`./keywords/${keywordFile(key)}`];
  return load ? await load() : null;
}

const MARKUP = new Set(["htmlmixed", "htmlembedded", "vue"]);

/** Loads what a language completes with; `key` is its highlighter's, null without one. */
export async function loadSetup(
  info: Pick<LanguageInfo, "id" | "type">,
  key: string | null,
  learned: LearnedWords | null,
): Promise<CompletionSetup> {
  const [mode = "", mime = ""] = key?.split(" ") ?? [];
  const markup = MARKUP.has(mode);
  const none = Promise.resolve(null);
  const [keywords, script, typescript, style, css, html] = await Promise.all([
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
  ]);
  const structure =
    mode === "xml" ? "xml" : mode === "javascript" && mime.endsWith("json") ? "json" : null;
  const prose = info.type === "prose";
  return {
    language: info.id,
    prose,
    keywords,
    script,
    typescript,
    style,
    css,
    html,
    structure,
    learned,
  };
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
      override: [(context) => suggest(setup, context)],
      defaultKeymap: false,
    }),
    // Above the editor's own keys: each does nothing while the list is closed.
    Prec.highest(
      keymap.of([
        { key: "Enter", run: acceptCompletion },
        { key: "Tab", run: acceptCompletion },
        { key: "Escape", run: closeCompletion },
        { key: "ArrowDown", run: moveCompletionSelection(true) },
        { key: "ArrowUp", run: moveCompletionSelection(false) },
        { key: "PageDown", run: moveCompletionSelection(true, "page") },
        { key: "PageUp", run: moveCompletionSelection(false, "page") },
      ]),
    ),
    EditorView.updateListener.of((update) => {
      for (const tr of update.transactions) {
        const picked = tr.annotation(pickedCompletion) as Suggestion | undefined;
        if (picked) accepted(picked.source);
      }
    }),
  ];
}
