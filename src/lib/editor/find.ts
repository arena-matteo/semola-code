// In-file find and replace (m1-editing-essentials, THINK decisions 2-3). `@codemirror/search`
// finds the matches (case, whole word, regex); this module adds what it lacks: the count and
// the current match, find in selection, regex replacements with groups, preserve case, Replace
// All as one undo step, and the match highlights. The find box (src/app) drives it through
// `setFind`.
import { SearchQuery } from "@codemirror/search";
import {
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { t } from "../i18n";

export interface FindOptions {
  search: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regexp: boolean;
  preserveCase: boolean;
  replace: string;
}

export const EMPTY_FIND: FindOptions = {
  search: "",
  caseSensitive: false,
  wholeWord: false,
  regexp: false,
  preserveCase: false,
  replace: "",
};

export interface Range {
  from: number;
  to: number;
}

/** A match; `groups` holds a regex match's captures ([0] is the whole match). */
export interface Match extends Range {
  groups?: readonly (string | undefined)[];
}

/** What the find box asks for: the options and, for find in selection, the ranges searched. */
export interface FindConfig {
  options: FindOptions;
  /** Null: the whole document. */
  scope: readonly Range[] | null;
}

/** Matches counted (and highlighted) at most; Replace All still replaces every match. */
export const MATCH_CAP = 10_000;

// ---------------------------------------------------------------------------------------------
// Query

/** The `@codemirror/search` query for a config; find in selection filters by the scope. */
export function queryOf(config: FindConfig): SearchQuery {
  const { options, scope } = config;
  return new SearchQuery({
    search: options.search,
    caseSensitive: options.caseSensitive,
    wholeWord: options.wholeWord,
    regexp: options.regexp,
    // Plain text is searched as typed (no \n escapes); regex has its own escapes.
    literal: !options.regexp,
    test: scope
      ? (_match, _state, from, to) => scope.some((r) => from >= r.from && to <= r.to)
      : undefined,
  });
}

/** Why a regex search finds nothing because the pattern is invalid, translated; else null. */
export function regexError(options: FindOptions): string | null {
  if (!options.regexp || options.search === "") return null;
  try {
    new RegExp(options.search, "gmu");
    return null;
  } catch (error) {
    try {
      // CodeMirror also accepts patterns that are valid without the u flag.
      new RegExp(options.search, "gm");
      return null;
    } catch {
      const reason = error instanceof Error ? error.message : String(error);
      return t("find.regexError", { reason });
    }
  }
}

function matchOf(value: { from: number; to: number; match?: RegExpExecArray | null }): Match {
  const match: Match = { from: value.from, to: value.to };
  if (value.match) match.groups = [...value.match];
  return match;
}

/** Every match from the start, up to `cap`; `capped` when there are more. */
export function findMatches(
  state: EditorState,
  config: FindConfig,
  cap = MATCH_CAP,
): { matches: Match[]; capped: boolean } {
  const query = queryOf(config);
  const matches: Match[] = [];
  if (!query.valid) return { matches, capped: false };
  const cursor = query.getCursor(state);
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    if (matches.length === cap) return { matches, capped: true };
    matches.push(matchOf(next.value));
  }
  return { matches, capped: false };
}

/** Index of the match the main selection covers exactly, else -1. */
export function currentIndex(state: EditorState, matches: readonly Match[]): number {
  const { from, to } = state.selection.main;
  return matches.findIndex((m) => m.from === from && m.to === to);
}

/**
 * The next match starting at `pos` (default: the end of the selection) that is not the
 * selection itself, wrapping to the start.
 */
export function nextMatch(state: EditorState, config: FindConfig, pos?: number): Match | null {
  const query = queryOf(config);
  if (!query.valid) return null;
  const { from: selFrom, to: selTo } = state.selection.main;
  const isSelection = (m: Range) => pos === undefined && m.from === selFrom && m.to === selTo;
  const after = query.getCursor(state, pos ?? selTo);
  for (let next = after.next(); !next.done; next = after.next()) {
    if (!isSelection(next.value)) return matchOf(next.value);
  }
  const first = query.getCursor(state).next();
  return first.done ? null : matchOf(first.value);
}

/** The last match starting before the selection, wrapping to the last one. */
export function previousMatch(state: EditorState, config: FindConfig): Match | null {
  const { matches } = findMatches(state, config, Number.MAX_SAFE_INTEGER);
  if (matches.length === 0) return null;
  const before = state.selection.main.from;
  for (let i = matches.length - 1; i >= 0; i--) if (matches[i]!.from < before) return matches[i]!;
  return matches[matches.length - 1]!;
}

// ---------------------------------------------------------------------------------------------
// Replacement

/** Regex replacement text: $1…$9, $& and $$, plus \n, \t and \\. Plain text is used as is. */
export function expandReplacement(replace: string, match: Match, regexp: boolean): string {
  if (!regexp) return replace;
  const groups = match.groups ?? [];
  return replace.replace(/\$([1-9&$])|\\([nt\\])/g, (_all, ref: string, escape: string) => {
    if (escape) return escape === "n" ? "\n" : escape === "t" ? "\t" : "\\";
    if (ref === "$") return "$";
    if (ref === "&") return groups[0] ?? "";
    return groups[Number(ref)] ?? "";
  });
}

type CaseKind = "upper" | "lower" | "title" | null;

function caseOf(text: string): CaseKind {
  const upper = text.toUpperCase();
  const lower = text.toLowerCase();
  if (upper === lower) return null; // no letters
  if (text === upper) return "upper";
  if (text === lower) return "lower";
  const [first = "", ...rest] = [...text];
  const tail = rest.join("");
  if (
    first === first.toUpperCase() &&
    first !== first.toLowerCase() &&
    tail === tail.toLowerCase()
  ) {
    return "title";
  }
  return null;
}

function applyCase(text: string, kind: CaseKind): string {
  switch (kind) {
    case "upper":
      return text.toUpperCase();
    case "lower":
      return text.toLowerCase();
    case "title": {
      const [first = "", ...rest] = [...text];
      return first.toUpperCase() + rest.join("");
    }
    default:
      return text;
  }
}

/**
 * The replacement adapted to the case of the matched text (preserve case):
 * - all upper → upper, all lower → lower, capitalised → first letter upper;
 * - other mixes → as typed;
 * - with hyphens or underscores in both and the same number of parts, part by part.
 */
export function preserveCase(matched: string, replacement: string): string {
  const split = /([-_])/;
  const mParts = matched.split(split);
  const rParts = replacement.split(split);
  if (mParts.length > 1 && mParts.length === rParts.length) {
    return rParts
      .map((part, i) => (i % 2 === 1 ? part : applyCase(part, caseOf(mParts[i]!))))
      .join("");
  }
  return applyCase(replacement, caseOf(matched));
}

/** The text that replaces one match. */
export function replacementFor(state: EditorState, options: FindOptions, match: Match): string {
  const text = expandReplacement(options.replace, match, options.regexp);
  return options.preserveCase ? preserveCase(state.sliceDoc(match.from, match.to), text) : text;
}

/**
 * Replace: when the selection is a match, replaces it and selects the next one; otherwise
 * selects the next match. Null when there is none.
 */
export function replaceOne(state: EditorState, config: FindConfig): TransactionSpec | null {
  const { matches } = findMatches(state, config, Number.MAX_SAFE_INTEGER);
  const index = currentIndex(state, matches);
  if (index === -1) {
    const next = nextMatch(state, config);
    return next ? { selection: { anchor: next.from, head: next.to }, scrollIntoView: true } : null;
  }
  const match = matches[index]!;
  const insert = replacementFor(state, config.options, match);
  const changes = state.changes({ from: match.from, to: match.to, insert });
  const after = state.update({ changes }).state;
  const mappedScope = config.scope?.map((r) => ({
    from: changes.mapPos(r.from, -1),
    to: changes.mapPos(r.to, 1),
  }));
  const next = nextMatch(
    after,
    { ...config, scope: mappedScope ?? null },
    match.from + insert.length,
  );
  return {
    changes,
    selection: next ? { anchor: next.from, head: next.to } : { anchor: match.from + insert.length },
    scrollIntoView: true,
    userEvent: "input.replace",
  };
}

/** Replace All: every match (no cap), as one transaction, so one undo step. */
export function replaceAll(
  state: EditorState,
  config: FindConfig,
): { spec: TransactionSpec; count: number } | null {
  const { matches } = findMatches(state, config, Number.MAX_SAFE_INTEGER);
  if (matches.length === 0) return null;
  const changes = matches.map((m) => ({
    from: m.from,
    to: m.to,
    insert: replacementFor(state, config.options, m),
  }));
  return {
    spec: { changes, userEvent: "input.replace.all", scrollIntoView: true },
    count: matches.length,
  };
}

// ---------------------------------------------------------------------------------------------
// Editor state: the active config (mapped through edits) and the highlights

/** Sets (or, with null, clears) the find config of an editor. */
export const setFind = StateEffect.define<FindConfig | null>();

export const findField = StateField.define<FindConfig | null>({
  create: () => null,
  update(config, tr) {
    for (const effect of tr.effects) if (effect.is(setFind)) config = effect.value;
    if (config?.scope && tr.docChanged) {
      // Find in selection keeps its ranges as the text changes.
      const scope = config.scope
        .map((r) => ({ from: tr.changes.mapPos(r.from, -1), to: tr.changes.mapPos(r.to, 1) }))
        .filter((r) => r.to > r.from);
      config = { ...config, scope };
    }
    return config;
  },
});

const matchMark = Decoration.mark({ class: "cm-find-match" });
const currentMark = Decoration.mark({ class: "cm-find-match cm-find-current" });
const scopeMark = Decoration.mark({ class: "cm-find-scope" });

function highlights(view: EditorView): DecorationSet {
  const config = view.state.field(findField, false);
  if (!config || config.options.search === "") return Decoration.none;
  const query = queryOf(config);
  if (!query.valid) return Decoration.none;
  const { from: selFrom, to: selTo } = view.state.selection.main;
  const marks = [];
  for (const scope of config.scope ?? []) marks.push(scopeMark.range(scope.from, scope.to));
  let count = 0;
  for (const { from, to } of view.visibleRanges) {
    const cursor = query.getCursor(view.state, from, to);
    for (let next = cursor.next(); !next.done && count < MATCH_CAP; next = cursor.next(), count++) {
      const m = next.value;
      if (m.from === m.to) continue; // zero-length matches cannot be marked
      marks.push(
        (m.from === selFrom && m.to === selTo ? currentMark : matchMark).range(m.from, m.to),
      );
    }
  }
  return Decoration.set(marks, true);
}

const highlighter = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = highlights(view);
    }
    update(update: ViewUpdate) {
      const changed =
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.startState.field(findField, false) !== update.state.field(findField, false);
      if (changed) this.decorations = highlights(update.view);
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const findTheme = EditorView.baseTheme({
  ".cm-find-match": { backgroundColor: "var(--wb-find-match, rgba(255, 200, 0, 0.35))" },
  ".cm-find-current": {
    backgroundColor: "var(--wb-find-current, rgba(255, 140, 0, 0.6))",
    outline: "1px solid var(--wb-find-current-border, rgba(200, 100, 0, 0.9))",
  },
  ".cm-find-scope": { backgroundColor: "var(--wb-find-scope, rgba(120, 160, 255, 0.15))" },
});

/** The find state and highlights; part of every editor. */
export function findExtensions(): Extension {
  return [findField, highlighter, findTheme];
}
