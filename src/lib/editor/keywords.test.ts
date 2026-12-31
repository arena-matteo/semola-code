import { describe, expect, it } from "vitest";
import { languages } from "../languages";
import { highlightKey, LOADERS } from "./highlight";
import { keywordFile, type KeywordList } from "./keywords";

const files = import.meta.glob<KeywordList>("./keywords/*.json", {
  eager: true,
  import: "default",
});
const listOf = (key: string): KeywordList | undefined => files[`./keywords/${keywordFile(key)}`];
const listOfLanguage = (id: string) => {
  const key = highlightKey(languages.find((l) => l.id === id)!);
  return key === null ? undefined : listOf(key);
};

describe("the keyword lists (m1-autocomplete-basic, THINK 1)", () => {
  it("cover at least 199 languages of the registry", () => {
    const covered = languages.filter((l) => {
      const key = highlightKey(l);
      return key !== null && listOf(key) !== undefined;
    });
    expect(covered.length).toBeGreaterThanOrEqual(199);
  });

  it("belong each to one loader", () => {
    const names = Object.keys(LOADERS).map(keywordFile);
    expect(new Set(names).size).toBe(names.length);
    for (const file of Object.keys(files)) expect(names).toContain(file.split("/").pop());
  });

  it("hold words of two characters or more, sorted, once each", () => {
    for (const [file, { words, ignoreCase }] of Object.entries(files)) {
      expect(words.length, file).toBeGreaterThan(0);
      expect(
        words.every((w, i) => w.length >= 2 && (i === 0 || words[i - 1]! < w)),
        file,
      ).toBe(true);
      if (ignoreCase) expect(words.every((w) => w === w.toLowerCase())).toBe(true);
    }
  });

  it.each([
    ["python", ["def", "class", "None", "print"]],
    ["javascript", ["function", "const", "undefined"]],
    ["typescript", ["interface", "readonly", "string"]],
    ["c", ["int", "struct", "NULL"]],
    ["csharp", ["namespace", "var", "string"]],
    ["java", ["public", "boolean"]],
    ["go", ["func", "chan", "error"]],
    ["rust", ["impl", "match", "u32"]],
    ["sql", ["select", "from", "where"]],
    ["shell", ["then", "esac", "function"]],
    ["cmake", ["add_executable"]],
    ["cobol", ["perform", "move"]],
  ])("give %s its words", (id, words) => {
    const list = listOfLanguage(id);
    for (const word of words) expect(list?.words).toContain(word);
  });

  it("keep the words of a relative out: no C++ in C, no TypeScript in JavaScript", () => {
    expect(listOfLanguage("c")!.words).not.toContain("namespace");
    expect(listOfLanguage("javascript")!.words).not.toContain("interface");
  });

  it("know the languages that ignore case", () => {
    expect(listOfLanguage("sql")!.ignoreCase).toBe(true);
    // Their modes color capitals too, but the languages tell them apart (review F3).
    for (const id of ["python", "lua", "tcl", "protocol-buffer", "stylus"]) {
      expect(listOfLanguage(id)!.ignoreCase, id).toBe(false);
    }
  });
});
