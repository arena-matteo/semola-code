// JSON with comments and trailing commas (as VS Code writes themes and settings), turned into
// plain JSON; strings are left untouched. The same rules as Rust's semola_core::jsonc.

export function stripJsonc(text: string): string {
  let out = "";
  let i = 0;
  const n = text.length;
  const skipBlank = (j: number): number => {
    for (;;) {
      while (j < n && /\s/.test(text[j]!)) j++;
      if (text.startsWith("//", j)) {
        while (j < n && text[j] !== "\n") j++;
      } else if (text.startsWith("/*", j)) {
        const end = text.indexOf("*/", j + 2);
        j = end < 0 ? n : end + 2;
      } else return j;
    }
  };
  while (i < n) {
    const c = text[i]!;
    if (c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (text.startsWith("//", i)) {
      while (i < n && text[i] !== "\n") i++;
    } else if (text.startsWith("/*", i)) {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
      out += " ";
    } else if (c === ",") {
      // A comma followed only by blanks and comments before } or ] is dropped.
      const next = text[skipBlank(i + 1)];
      if (next !== "}" && next !== "]") out += c;
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** Parses JSON with comments; throws like JSON.parse. */
export function parseJsonc(text: string): unknown {
  return JSON.parse(stripJsonc(text));
}
