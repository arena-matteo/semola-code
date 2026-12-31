// Tests for keywords.mjs (node --test): how the words are derived, on a small mode and grammar.
import { test } from "node:test";
import assert from "node:assert/strict";
import { StreamLanguage } from "@codemirror/language";
import { pythonLanguage } from "@codemirror/lang-python";
import { tags as t } from "@lezer/highlight";
import { colored, finish, fromGrammar, fromMode, isKeywordTag } from "./keywords.mjs";

/** A mode with these keywords; `extra` colors other words, `flags` go to the comparison. */
function mode(words, { ignoreCase = false, extra = () => null } = {}) {
  const set = new Set(words);
  return StreamLanguage.define({
    token(stream) {
      if (stream.eatSpace()) return null;
      if (!stream.match(/^[\w-]+/)) {
        stream.next();
        return null;
      }
      const word = stream.current();
      if (set.has(ignoreCase ? word.toLowerCase() : word)) return "keyword";
      return extra(word, stream);
    },
  });
}

test("a stream mode gives the words of its source that it colors as keywords", () => {
  const source = 'const words = "begin end while"; function helper(state) { return state; }';
  const { words, ignoreCase } = fromMode(mode(["begin", "end", "while"]), source);
  assert.deepEqual([...words].sort(), ["begin", "end", "while"]);
  assert.equal(ignoreCase, false);
});

test("a color given for the shape of a word alone does not make it a keyword", () => {
  // As Haskell: every capitalized word is a type.
  const language = mode(["case"], { extra: (word) => (/^[A-Z]/.test(word) ? "type" : null) });
  const { words } = fromMode(language, "case String Helper STATE");
  assert.deepEqual([...words], ["case"]);
});

test("a word may be a keyword only where the mode expects it", () => {
  // As COBOL: the first columns are not code.
  const language = mode([], {
    extra: (word, stream) => (word === "move" && stream.column() > 6 ? "keyword" : null),
  });
  assert.deepEqual([...fromMode(language, "move nothing").words], ["move"]);
});

test("a language that ignores case is told by its capitals, and listed in lower case", () => {
  const words = ["select", "from", "where", "order", "group"];
  const derived = fromMode(mode(words, { ignoreCase: true }), "SELECT from Where order group");
  assert.equal(derived.ignoreCase, true);
  assert.deepEqual(finish(derived), { ignoreCase: true, words: [...words].sort() });
});

test("a grammar gives its keyword nodes, not its structure", () => {
  const { words } = fromGrammar(pythonLanguage);
  for (const word of ["def", "class", "lambda", "while"]) assert.ok(words.has(word), word);
  assert.ok(!words.has("Script") && !words.has("VariableName"));
});

test("the extra words are added, the excluded ones left out, the rest sorted without repeats", () => {
  const derived = { words: new Set(["while", "do", "helper", "x"]), ignoreCase: false };
  const list = finish(derived, { add: ["do", "True"], exclude: { "a reason": ["helper"] } });
  assert.deepEqual(list, { ignoreCase: false, words: ["True", "do", "while"] });
});

test("only the colors of keywords, constants, builtins and types count", () => {
  assert.ok(isKeywordTag(t.controlKeyword) && isKeywordTag(t.bool) && isKeywordTag(t.typeName));
  assert.ok(!isKeywordTag(t.variableName) && !isKeywordTag(t.string) && !isKeywordTag(t.comment));
  assert.equal(colored(mode(["if"]), "if", ""), true);
  assert.equal(colored(mode(["if"]), "iff", ""), false);
});
