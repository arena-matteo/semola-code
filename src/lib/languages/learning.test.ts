import { describe, expect, it, vi } from "vitest";
import { detectLanguage, languageById } from "./index";
import {
  createLearning,
  editDistance,
  emptyMemory,
  learningKey,
  parseMemory,
  wordsOf,
  LEARNING_VERSION,
  NEXT_PER_WORD,
  WORDS_PER_FILE,
  WORDS_PER_LANGUAGE,
  type LearningMemory,
} from "./learning";

function setup(initial: unknown = {}) {
  const writes: LearningMemory[] = [];
  const log = vi.fn();
  const io = {
    read: vi.fn(async () => initial),
    write: vi.fn(async (m: LearningMemory) => {
      writes.push(JSON.parse(JSON.stringify(m)) as LearningMemory);
    }),
  };
  const learning = createLearning(io, log, languageById);
  return { learning, io, log, writes };
}

const CPP_HEADER = "#pragma once\nint area(int w, int h);\nint perimeter(int w, int h);\n";
const detectWith = (learning: ReturnType<typeof setup>["learning"], path: string, text: string) =>
  learning.apply(learningKey(path, text), text, detectLanguage({ path, text }));

describe("learningKey", () => {
  it.each([
    ["src/a.h", "", "ext:.h"],
    ["types.D.TS", "", "ext:.ts"],
    ["Makefile", "", "name:Makefile"],
    [null, "#!/usr/bin/env python3\n", "interpreter:python3"],
    ["", "hello", "none"],
  ])("%s -> %s", (path, text, key) => {
    expect(learningKey(path, text)).toBe(key);
  });
});

describe("words and distance", () => {
  it("wordsOf keeps words of 2 to 64 characters, letters and digits, in order", () => {
    expect(wordsOf("int x = foo_bar(2, $el); città 9ab")).toEqual([
      "int",
      "foo_bar",
      "$el",
      "città",
      "ab",
    ]);
    expect(wordsOf("a".repeat(65))).toEqual([]);
  });

  it("editDistance counts swaps as one edit and stops above the limit", () => {
    expect(editDistance("retrun", "return")).toBe(1);
    expect(editDistance("fucntion", "function")).toBe(1);
    expect(editDistance("pritn", "print")).toBe(1);
    expect(editDistance("lenght", "length")).toBe(1);
    expect(editDistance("cosnt", "const")).toBe(1);
    expect(editDistance("whiel", "while")).toBe(1);
    expect(editDistance("improt", "import")).toBe(1);
    expect(editDistance("abc", "abc")).toBe(0);
    expect(editDistance("abc", "xyz")).toBe(3);
    expect(editDistance("a", "abcdef")).toBe(3);
  });
});

describe("parseMemory", () => {
  it("drops a memory of another version or shape", () => {
    expect(parseMemory({})).toEqual(emptyMemory());
    expect(parseMemory(null)).toEqual(emptyMemory());
    expect(parseMemory({ version: 99, choices: { a: { c: 1 } } })).toEqual(emptyMemory());
  });

  it("keeps valid entries and skips broken ones", () => {
    const m = parseMemory({
      version: LEARNING_VERSION,
      choices: { "ext:.h": { cpp: 2 }, bad: { cpp: "x" } },
      languages: {
        cpp: { corrections: 2, words: { int: 2 }, next: { int: { area: 1 }, x: 3 } },
        broken: { corrections: 1, words: [] },
      },
    });
    expect(m.choices).toEqual({ "ext:.h": { cpp: 2 } });
    expect(m.languages).toEqual({
      cpp: { corrections: 2, words: { int: 2 }, next: { int: { area: 1 } } },
    });
  });
});

describe("createLearning", () => {
  it("records a correction: the choice for the key, the words and the next words", async () => {
    const { learning, writes, log } = setup();
    await learning.recordCorrection("ext:.h", "c", "cpp", CPP_HEADER);
    const m = writes.at(-1)!;
    expect(m.version).toBe(LEARNING_VERSION);
    expect(m.choices).toEqual({ "ext:.h": { cpp: 1 } });
    expect(m.languages.cpp!.corrections).toBe(1);
    expect(m.languages.cpp!.words).toMatchObject({
      pragma: 1,
      once: 1,
      int: 1,
      area: 1,
      perimeter: 1,
    });
    // One-letter words (w, h) are not words: "int w, int h" is int followed by int.
    expect(m.languages.cpp!.next.int).toEqual({ area: 1, perimeter: 1, int: 3 });
    expect(log).toHaveBeenCalledWith("language.learning", {
      action: "record",
      language: "cpp",
      detected: "c",
      corrections: 1,
    });
    expect(JSON.stringify(log.mock.calls)).not.toContain("perimeter");
  });

  it("ignores a correction to the same or an unknown language", async () => {
    const { learning, io } = setup();
    await learning.recordCorrection("ext:.h", "c", "c", CPP_HEADER);
    await learning.recordCorrection("ext:.h", "c", "no-such", CPP_HEADER);
    expect(io.write).not.toHaveBeenCalled();
  });

  it("bounds the words per file, per word and per language", async () => {
    const { learning, writes } = setup();
    const many = Array.from({ length: WORDS_PER_FILE + 50 }, (_, i) => `w${i}`).join(" ");
    await learning.recordCorrection("none", "text", "python", many);
    expect(Object.keys(writes.at(-1)!.languages.python!.words)).toHaveLength(WORDS_PER_FILE);
    const after = Array.from({ length: NEXT_PER_WORD + 10 }, (_, i) => `go x${i}`).join(" ");
    await learning.recordCorrection("none", "text", "go", after);
    expect(Object.keys(writes.at(-1)!.languages.go!.next.go!)).toHaveLength(NEXT_PER_WORD);
    for (let f = 0; f < 12; f++) {
      const text = Array.from({ length: WORDS_PER_FILE }, (_, i) => `f${f}w${i}`).join(" ");
      await learning.recordCorrection("none", "text", "ruby", text);
    }
    expect(Object.keys(writes.at(-1)!.languages.ruby!.words)).toHaveLength(WORDS_PER_LANGUAGE);
  });

  it("the learned step: the file's words decide among the user's choices for its kind", async () => {
    const { learning } = setup();
    expect(detectWith(learning, "a.h", CPP_HEADER).language.id).toBe("c");
    await learning.recordCorrection("ext:.h", "c", "cpp", CPP_HEADER);
    const similar = "#pragma once\nint area(int w, int h);\n";
    expect(detectWith(learning, "b.h", similar)).toMatchObject({
      language: { id: "cpp" },
      by: "learned",
    });
    // A different header of the same kind keeps the detection: its words are not the model's.
    const other = "#include <stdio.h>\nstruct point { double lat; double lon; };\n";
    expect(detectWith(learning, "c.h", other)).toMatchObject({
      language: { id: "c" },
      by: "heuristics",
    });
    // Another kind of file is not affected.
    expect(detectWith(learning, "a.c", similar).language.id).toBe("c");
  });

  it("an unsure detection takes the user's usual choice for the kind of file", async () => {
    const { learning } = setup();
    await learning.recordCorrection("ext:.pl", "perl", "prolog", "foo(X) :- bar(X).");
    await learning.recordCorrection("ext:.pl", "perl", "prolog", "baz(Y) :- qux(Y).");
    expect(detectWith(learning, "x.pl", "")).toMatchObject({
      language: { id: "prolog" },
      by: "learned",
    });
    // A sure detection (Linguist's rule matched) stays.
    expect(detectWith(learning, "x.pl", "use strict;\nmy $x;").language.id).toBe("perl");
    await learning.recordCorrection("none", "text", "markdown", "# Notes");
    expect(detectWith(learning, "", "just words")).toMatchObject({
      language: { id: "markdown" },
      by: "learned",
    });
  });

  it("never replaces the user's override", async () => {
    const { learning } = setup();
    await learning.recordCorrection("ext:.h", "c", "cpp", CPP_HEADER);
    const base = detectLanguage({ path: "a.h", text: CPP_HEADER, override: "c" });
    expect(learning.apply("ext:.h", CPP_HEADER, base)).toBe(base);
  });

  it("off: nothing is used or recorded, the memory stays", async () => {
    const { learning, io } = setup();
    await learning.recordCorrection("ext:.h", "c", "cpp", CPP_HEADER);
    learning.setEnabled(false);
    expect(learning.enabled()).toBe(false);
    expect(detectWith(learning, "b.h", CPP_HEADER).language.id).toBe("c");
    await learning.recordCorrection("ext:.h", "c", "objective-c", CPP_HEADER);
    expect(io.write).toHaveBeenCalledTimes(1);
    expect(learning.suggest("cpp", "pe")).toEqual([]);
    expect(learning.nearest("cpp", "perimter")).toEqual([]);
    learning.setEnabled(true);
    expect(detectWith(learning, "b.h", CPP_HEADER).language.id).toBe("cpp");
  });

  it("suggest: words by prefix, those seen after the previous word first", async () => {
    const { learning } = setup();
    await learning.recordCorrection("ext:.py", "python", "python", "x");
    await learning.recordCorrection(
      "none",
      "text",
      "python",
      "import os\nimport sys\nprint(os.path)\nprint(sys.argv)\nimport os",
    );
    expect(learning.suggest("python", "pr")).toEqual(["print"]);
    expect(learning.suggest("python", "", "import")).toEqual([
      "os",
      "sys",
      "argv",
      "import",
      "path",
      "print",
    ]);
    expect(learning.suggest("python", "s", "import")).toEqual(["sys"]);
    expect(learning.suggest("python", "IM")).toEqual(["import"]);
    expect(learning.suggest("python", "import")).toEqual([]);
    expect(learning.suggest("rust", "pr")).toEqual([]);
    expect(learning.suggest("python", "", null, 2)).toHaveLength(2);
  });

  it("nearest: known words at most 2 edits away, nearest first; none for a known word", async () => {
    const { learning } = setup();
    await learning.recordCorrection(
      "none",
      "text",
      "javascript",
      "function length return const console",
    );
    expect(learning.nearest("javascript", "fucntion")).toEqual(["function"]);
    expect(learning.nearest("javascript", "lenght")).toEqual(["length"]);
    expect(learning.nearest("javascript", "retrun")).toEqual(["return"]);
    expect(learning.nearest("javascript", "return")).toEqual([]);
    expect(learning.nearest("javascript", "zzzzzz")).toEqual([]);
    expect(learning.nearest("javascript", "co")).toEqual([]);
    expect(learning.nearest("python", "retrun")).toEqual([]);
  });

  it("counts and clears per language or all, and logs it", async () => {
    const { learning, writes, log } = setup();
    await learning.recordCorrection("ext:.h", "c", "cpp", CPP_HEADER);
    await learning.recordCorrection("ext:.h", "cpp", "objective-c", "@interface A\n@end");
    await learning.recordCorrection("ext:.m", "objective-c", "matlab", "x = 1;");
    await learning.recordCorrection("ext:.h", "c", "cpp", CPP_HEADER);
    expect(learning.counts()).toEqual([
      { language: "cpp", corrections: 2 },
      { language: "matlab", corrections: 1 },
      { language: "objective-c", corrections: 1 },
    ]);
    await learning.clear("cpp");
    expect(writes.at(-1)!.choices).toEqual({
      "ext:.h": { "objective-c": 1 },
      "ext:.m": { matlab: 1 },
    });
    expect(writes.at(-1)!.languages.cpp).toBeUndefined();
    expect(log).toHaveBeenLastCalledWith("language.learning", {
      action: "clear",
      language: "cpp",
      corrections: 2,
    });
    await learning.clear("matlab");
    expect(writes.at(-1)!.choices).toEqual({ "ext:.h": { "objective-c": 1 } });
    await learning.clear(null);
    expect(writes.at(-1)).toEqual(emptyMemory());
    expect(log).toHaveBeenLastCalledWith("language.learning", {
      action: "clear",
      language: "all",
      corrections: 1,
    });
    expect(learning.counts()).toEqual([]);
  });

  it("loads the saved memory once, and starts empty when it cannot be read", async () => {
    const saved = {
      version: LEARNING_VERSION,
      choices: { "ext:.h": { cpp: 1 } },
      languages: { cpp: { corrections: 1, words: { int: 1 }, next: {} } },
    };
    const { learning, io } = setup(saved);
    await Promise.all([learning.load(), learning.load()]);
    expect(io.read).toHaveBeenCalledTimes(1);
    expect(learning.counts()).toEqual([{ language: "cpp", corrections: 1 }]);
    const failing = createLearning(
      { read: () => Promise.reject(new Error("io")), write: async () => undefined },
      () => undefined,
      languageById,
    );
    await failing.load();
    expect(failing.counts()).toEqual([]);
  });

  it("logs a failed write without throwing", async () => {
    const log = vi.fn();
    const learning = createLearning(
      { read: async () => ({}), write: () => Promise.reject(new Error("disk full")) },
      log,
      languageById,
    );
    await learning.recordCorrection("ext:.h", "c", "cpp", CPP_HEADER);
    expect(log).toHaveBeenLastCalledWith("language.learning", {
      action: "writeFailed",
      error: "Error: disk full",
    });
  });
});
