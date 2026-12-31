#!/usr/bin/env node
// The keyword lists of the autocomplete (m1-autocomplete-basic, THINK decision 1), derived from the
// installed highlighters: one JSON file per loader key of src/lib/editor/highlight.ts, in
// src/lib/editor/keywords/.
//
//   node scripts/languages/keywords.mjs           writes the lists (after an update of the packages)
//   node scripts/languages/keywords.mjs --check   exit 1 when the committed lists differ
//
// Where the words come from:
// - a Lezer grammar names its keyword nodes after the keyword ("def"), with a keyword's color;
// - a stream mode has its words in its source: each word written there is parsed by the mode, alone
//   on a line, and kept when the mode colors it as a keyword, a constant, a builtin or a type.
// keywords-extra.json adds words that neither way finds and leaves out wrong ones.
import { readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { getStyleTags, highlightTree, tagHighlighter, tags as t } from "@lezer/highlight";
import { format } from "prettier";
import { createServer } from "vite";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "../..");
const OUT = join(ROOT, "src/lib/editor/keywords");

/** Where a word may stand to be read as a keyword: at the start, indented, after a parenthesis. */
const PLACES = ["", "        ", "("];
/**
 * Words of no language, one per shape: where the mode colors one of them, by its capitals for
 * example, the color of a word of that shape says nothing.
 */
const NONSENSE = { lower: "qzxwv", title: "Qzxwv", upper: "QZXWV" };

function shapeOf(word) {
  if (!/^[A-Z]/.test(word)) return "lower";
  return /[a-z]/.test(word) ? "title" : "upper";
}

const WANTED = [
  t.keyword,
  t.atom,
  t.bool,
  t.typeName,
  t.standard(t.variableName),
  t.standard(t.name),
];

/** Whether a highlight tag is the color of a word worth suggesting. */
export function isKeywordTag(tag) {
  return tag.set.some((parent) => WANTED.includes(parent));
}

const highlighter = tagHighlighter(
  // Every tag that counts, with the sub-tags of keyword and atom that a mode may name.
  [
    ...WANTED,
    t.controlKeyword,
    t.definitionKeyword,
    t.moduleKeyword,
    t.operatorKeyword,
    t.modifier,
    t.self,
    t.null,
  ].map((tag) => ({ tag, class: "k" })),
);

/** Whether `language` colors the whole of `word`, written after `before`, as a keyword. */
export function colored(language, word, before) {
  const text = `${before}${word} `;
  let found = false;
  highlightTree(language.parser.parse(text), highlighter, (from, to) => {
    if (from === before.length && to === before.length + word.length) found = true;
  });
  return found;
}

/** The words a stream mode colors as keywords, among those written in its source. */
export function fromMode(language, source) {
  const blind = PLACES.map((place) =>
    Object.keys(NONSENSE).filter((shape) => colored(language, NONSENSE[shape], place)),
  );
  const known = (word) =>
    PLACES.some((place, i) => !blind[i].includes(shapeOf(word)) && colored(language, word, place));
  const words = new Set();
  let upper = 0;
  for (const word of new Set(source.match(/[A-Za-z][A-Za-z0-9_]+(?:-[A-Za-z0-9_]+)*/g) ?? [])) {
    if (!known(word)) continue;
    words.add(word);
    const other = word.toUpperCase() === word ? word.toLowerCase() : word.toUpperCase();
    if (known(other)) upper += 1;
  }
  // A language that ignores case colors both forms of (nearly) every word.
  return { words, ignoreCase: words.size >= 5 && upper >= words.size * 0.9 };
}

/** The keywords a Lezer grammar names its nodes after. */
export function fromGrammar(language) {
  const words = new Set();
  for (const type of language.parser.nodeSet.types) {
    if (!/^[a-z][A-Za-z_]+$/.test(type.name)) continue;
    const style = getStyleTags({ type, matchContext: () => true });
    if (style?.tags.some(isKeywordTag)) words.add(type.name);
  }
  return { words, ignoreCase: false };
}

/** One list: derived words, plus the extra ones, less the excluded ones, sorted by code unit. */
export function finish(derived, extra = {}) {
  const words = new Set([...derived.words, ...(extra.add ?? [])]);
  for (const word of Object.values(extra.exclude ?? {}).flat()) words.delete(word);
  const ignoreCase = extra.ignoreCase ?? derived.ignoreCase;
  const kept = new Map();
  for (const word of words) {
    if (word.length < 2) continue;
    const form = ignoreCase ? word.toLowerCase() : word;
    kept.set(form, form);
  }
  return { ignoreCase, words: [...kept.keys()].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)) };
}

const serialize = (list) =>
  format(JSON.stringify(list), { parser: "json", printWidth: 100, endOfLine: "lf" });

/** Every list, by file name. */
async function lists() {
  const extra = JSON.parse(readFileSync(join(HERE, "keywords-extra.json"), "utf8")).lists;
  const require = createRequire(import.meta.url);
  // Vite reads highlight.ts as the app does, so the loaders are the app's own.
  const server = await createServer({
    root: ROOT,
    logLevel: "error",
    appType: "custom",
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  });
  try {
    const { LOADERS } = await server.ssrLoadModule("/src/lib/editor/highlight.ts");
    const { keywordFile } = await server.ssrLoadModule("/src/lib/editor/keywords.ts");
    const unknown = Object.keys(extra).filter((key) => !(key in LOADERS));
    if (unknown.length > 0) throw new Error(`keywords-extra.json: no loader ${unknown.join(", ")}`);
    const out = new Map();
    for (const [key, load] of Object.entries(LOADERS)) {
      const language = await load();
      // The dialects of lang-sql have their words in its source too, not in its grammar.
      const mode = /@codemirror\/(?:legacy-modes\/mode\/[\w-]+|lang-sql)/.exec(
        load.toString(),
      )?.[0];
      const derived = mode
        ? fromMode(language, readFileSync(require.resolve(mode), "utf8"))
        : fromGrammar(language);
      const list = finish(derived, extra[key]);
      if (list.words.length > 0) out.set(keywordFile(key), await serialize(list));
    }
    return out;
  } finally {
    await server.close();
  }
}

async function main(args) {
  const made = await lists();
  const present = readdirSync(OUT, { withFileTypes: true }).map((entry) => entry.name);
  if (args.includes("--check")) {
    const wrong = [...made]
      .filter(
        ([name, text]) =>
          !present.includes(name) ||
          readFileSync(join(OUT, name), "utf8").replaceAll("\r\n", "\n") !== text,
      )
      .map(([name]) => name);
    wrong.push(...present.filter((name) => !made.has(name)));
    if (wrong.length > 0) {
      console.error(
        `keywords: ${wrong.join(", ")}: not what the installed packages give; run node scripts/languages/keywords.mjs`,
      );
      return 1;
    }
    console.log(`keywords: ${made.size} lists, as the installed packages give`);
    return 0;
  }
  for (const name of present.filter((n) => n.endsWith(".json") && !made.has(n)))
    rmSync(join(OUT, name));
  for (const [name, text] of made) writeFileSync(join(OUT, name), text);
  console.log(`keywords: ${made.size} lists written`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  mkdirSync(OUT, { recursive: true });
  process.exitCode = await main(process.argv.slice(2));
}
