import { beforeAll, describe, expect, it } from "vitest";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { undo } from "@codemirror/commands";
import {
  EMPTY_FIND,
  MATCH_CAP,
  currentIndex,
  expandReplacement,
  findField,
  findMatches,
  nextMatch,
  preserveCase,
  previousMatch,
  regexError,
  replaceAll,
  replaceOne,
  setFind,
  type FindConfig,
  type FindOptions,
} from "./find";
import { createEditorState } from "./editor";
import { setCurrentLocale } from "../i18n/state.svelte";

beforeAll(() => {
  // jsdom has no layout: CodeMirror only needs these to exist.
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 };
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => ({ ...rect, toJSON: () => rect }) as DOMRect;
});

const cfg = (options: Partial<FindOptions>, scope: FindConfig["scope"] = null): FindConfig => ({
  options: { ...EMPTY_FIND, ...options },
  scope,
});
const at = (doc: string, anchor = 0, head = anchor) =>
  EditorState.create({ doc, selection: { anchor, head } });
const texts = (state: EditorState, config: FindConfig) =>
  findMatches(state, config).matches.map((m) => state.sliceDoc(m.from, m.to));
const apply = (state: EditorState, spec: TransactionSpec | null) => state.update(spec!).state;

describe("preserve case (roadmap evidence table)", () => {
  it.each([
    // matched, replacement typed, result
    ["foo", "bar", "bar"],
    ["foo", "Bar", "bar"],
    ["Foo", "bar", "Bar"],
    ["Foo", "bAR", "BAR"],
    ["FOO", "bar", "BAR"],
    ["FOO", "Bar", "BAR"],
    ["fOO", "bar", "bar"], // mixed: as typed
    ["fOo", "BaR", "BaR"],
    ["A", "b", "B"], // one letter: upper
    ["a", "B", "b"],
    ["123", "bar", "bar"], // no letters: as typed
    ["città", "paese", "paese"],
    ["Città", "paese", "Paese"],
    ["CITTÀ", "paese", "PAESE"],
    ["ëlan", "über", "über"],
    ["Ëlan", "über", "Über"],
    // Parts, when both have the same number of hyphen or underscore parts.
    ["foo-bar", "baz-qux", "baz-qux"],
    ["Foo-Bar", "baz-qux", "Baz-Qux"],
    ["FOO_bar", "baz_qux", "BAZ_qux"],
    ["foo_Bar", "baz-qux", "baz-Qux"], // the replacement keeps its own separators
    ["Foo-bar", "bazqux", "Bazqux"], // different part counts: whole word
    ["FOO-BAR", "baz", "BAZ"],
  ])("%s + %s → %s", (matched, replacement, result) => {
    expect(preserveCase(matched, replacement)).toBe(result);
  });
});

describe("finding", () => {
  it("is case-insensitive by default; Match Case and Whole Word narrow it", () => {
    const state = at("Cat cat catalog CAT");
    expect(texts(state, cfg({ search: "cat" }))).toEqual(["Cat", "cat", "cat", "CAT"]);
    expect(texts(state, cfg({ search: "cat", caseSensitive: true }))).toEqual(["cat", "cat"]);
    expect(texts(state, cfg({ search: "cat", wholeWord: true }))).toEqual(["Cat", "cat", "CAT"]);
  });

  it("searches plain text as typed, and regular expressions with groups", () => {
    const state = at("a.b axb\\n");
    expect(texts(state, cfg({ search: "a.b" }))).toEqual(["a.b"]);
    expect(texts(state, cfg({ search: "\\n" }))).toEqual(["\\n"]);
    const re = findMatches(at("x=1, y=22"), cfg({ search: "(\\w)=(\\d+)", regexp: true }));
    expect(re.matches.map((m) => m.groups)).toEqual([
      ["x=1", "x", "1"],
      ["y=22", "y", "22"],
    ]);
  });

  it("an empty search or an invalid regex finds nothing; the regex error is translated", () => {
    expect(findMatches(at("abc"), cfg({ search: "" })).matches).toEqual([]);
    expect(findMatches(at("abc"), cfg({ search: "a(", regexp: true })).matches).toEqual([]);
    expect(regexError({ ...EMPTY_FIND, search: "a(", regexp: true })).toMatch(
      /^Invalid regular expression: /,
    );
    setCurrentLocale("it");
    expect(regexError({ ...EMPTY_FIND, search: "a(", regexp: true })).toMatch(
      /^Espressione regolare non valida: /,
    );
    setCurrentLocale("en");
    expect(regexError({ ...EMPTY_FIND, search: "a(" })).toBeNull(); // not a regex search
    expect(regexError({ ...EMPTY_FIND, search: "a+", regexp: true })).toBeNull();
  });

  it("counts up to the cap and says when there are more", () => {
    const state = at("x".repeat(MATCH_CAP + 5));
    const result = findMatches(state, cfg({ search: "x" }));
    expect(result.matches).toHaveLength(MATCH_CAP);
    expect(result.capped).toBe(true);
    expect(findMatches(at("xx"), cfg({ search: "x" })).capped).toBe(false);
  });

  it("the current match is the one the selection covers", () => {
    const config = cfg({ search: "ab" });
    const state = at("ab ab ab", 3, 5);
    expect(currentIndex(state, findMatches(state, config).matches)).toBe(1);
    expect(currentIndex(at("ab ab ab", 4), findMatches(state, config).matches)).toBe(-1);
  });

  it("next and previous wrap around", () => {
    const config = cfg({ search: "ab" });
    expect(nextMatch(at("ab ab ab", 3, 5), config)).toMatchObject({ from: 6, to: 8 });
    expect(nextMatch(at("ab ab ab", 6, 8), config)).toMatchObject({ from: 0, to: 2 });
    expect(nextMatch(at("ab ab ab", 1), config)).toMatchObject({ from: 3, to: 5 });
    expect(previousMatch(at("ab ab ab", 3, 5), config)).toMatchObject({ from: 0, to: 2 });
    expect(previousMatch(at("ab ab ab", 0, 2), config)).toMatchObject({ from: 6, to: 8 });
    expect(nextMatch(at("none"), config)).toBeNull();
    expect(previousMatch(at("none"), config)).toBeNull();
  });

  it("find in selection keeps to the scope, and the scope follows edits", () => {
    const doc = "one two\none two\none two";
    const scope = [{ from: 8, to: 15 }];
    expect(texts(at(doc), cfg({ search: "two" }, scope))).toEqual(["two"]);
    const view = new EditorView({ state: createEditorState(doc) });
    view.dispatch({ effects: setFind.of(cfg({ search: "two" }, scope)) });
    view.dispatch({ changes: { from: 0, insert: "xx\n" } });
    expect(view.state.field(findField)!.scope).toEqual([{ from: 11, to: 18 }]);
    expect(texts(view.state, view.state.field(findField)!)).toEqual(["two"]);
    view.destroy();
  });
});

describe("replacing", () => {
  it("expands $1-$9, $&, $$ and \\n \\t \\\\ in regex mode only", () => {
    const match = { from: 0, to: 3, groups: ["x=1", "x", "1"] };
    expect(expandReplacement("$2-$1 [$&] $$ $9", match, true)).toBe("1-x [x=1] $ ");
    expect(expandReplacement("a\\nb\\tc\\\\d", match, true)).toBe("a\nb\tc\\d");
    expect(expandReplacement("$1\\n", match, false)).toBe("$1\\n");
  });

  it("Replace on a match replaces it and selects the next; elsewhere it only selects", () => {
    const config = cfg({ search: "cat", replace: "dog" });
    let state = at("cat cat", 2);
    const select = replaceOne(state, config);
    state = apply(state, select);
    expect(state.doc.toString()).toBe("cat cat");
    expect(state.selection.main).toMatchObject({ from: 4, to: 7 });
    state = apply(state, replaceOne(state, config));
    expect(state.doc.toString()).toBe("cat dog");
    expect(state.selection.main).toMatchObject({ from: 0, to: 3 });
    expect(replaceOne(at("none"), config)).toBeNull();
  });

  it("Replace All with a regex, groups and preserve case is one undo step", () => {
    const doc = "Name = value\nNAME = other\nNAME = OTHER\nname = third\n";
    const view = new EditorView({ state: createEditorState(doc) });
    const result = replaceAll(
      view.state,
      cfg({ search: "^(name) = (\\w+)$", regexp: true, replace: "key: $2", preserveCase: true }),
    )!;
    expect(result.count).toBe(4);
    view.dispatch(result.spec);
    // The case of the whole match decides: capitalised, mixed (as typed), upper, lower.
    expect(view.state.doc.toString()).toBe("Key: value\nkey: other\nKEY: OTHER\nkey: third\n");
    undo(view);
    expect(view.state.doc.toString()).toBe(doc);
    view.destroy();
  });

  it("Replace All ignores the count cap and keeps to the scope", () => {
    const many = at("x".repeat(MATCH_CAP + 5));
    expect(replaceAll(many, cfg({ search: "x", replace: "y" }))!.count).toBe(MATCH_CAP + 5);
    const scoped = at("a a a");
    const result = replaceAll(scoped, cfg({ search: "a", replace: "b" }, [{ from: 2, to: 5 }]))!;
    expect(apply(scoped, result.spec).doc.toString()).toBe("a b b");
    expect(replaceAll(at("none"), cfg({ search: "a" }))).toBeNull();
  });
});

describe("highlights", () => {
  it("marks every visible match while a search is set, the current one stronger", () => {
    const view = new EditorView({ state: createEditorState("ab ab ab") });
    document.body.appendChild(view.dom);
    view.dispatch({
      effects: setFind.of(cfg({ search: "ab" })),
      selection: { anchor: 3, head: 5 },
    });
    expect(view.dom.querySelectorAll(".cm-find-match")).toHaveLength(3);
    expect(view.dom.querySelectorAll(".cm-find-current")).toHaveLength(1);
    view.dispatch({ effects: setFind.of(null) });
    expect(view.dom.querySelectorAll(".cm-find-match")).toHaveLength(0);
    view.destroy();
  });
});
