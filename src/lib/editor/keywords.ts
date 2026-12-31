// The keyword lists of the autocomplete (m1-autocomplete-basic, THINK decision 1): one JSON file per
// loader key of highlight.ts, written by scripts/languages/keywords.mjs.

/** The words of a highlighter; lower case when its languages ignore case. */
export interface KeywordList {
  ignoreCase: boolean;
  words: string[];
}

/** The file of a loader key: "clike text/x-c++src" is `clike--text-x-cppsrc.json`. */
export function keywordFile(key: string): string {
  const [mode, mime] = key.split(" ") as [string, string];
  const part = (s: string) =>
    s
      .replace(/\+/g, "p")
      .replace(/#/g, "sharp")
      .replace(/[^\w.]/g, "-");
  return `${part(mode)}--${part(mime)}.json`;
}
