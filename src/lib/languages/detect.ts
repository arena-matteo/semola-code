// Language detection (m1-language-registry, THINK 2, 3 and 5): which language a file is written
// in, from its name and its text, with the registry generated from GitHub Linguist
// (registry.json, scripts/languages/generate.py). No runtime import: `createDetector` takes the
// registry, so scripts/languages/samples_check.py can run this file in Node as it is.
//
// The steps, the first that settles wins:
//   override   - a language the user chose for this document;
//   filename   - the file's exact name (Dockerfile), then the name ignoring case;
//   extension  - the longest known extension (.d.ts before .ts), ignoring case;
//   shebang    - the interpreter of a `#!` line (env, its options, a version suffix), alone or
//                to choose among the extension's languages;
//   heuristics - Linguist's rules for an ambiguous extension, on the first 50 KB of text;
//   fallback   - still more than one: popular languages first, then the language whose primary
//                extension it is, then by name;
//   sniff      - no name gives a language: JSON, XML, HTML or YAML by their first characters;
//   plain      - none of the above: plain text.

/** A pattern translated from Ruby to JavaScript by scripts/languages/rubyregex.py. */
export interface RegistryPattern {
  source: string;
  flags: string;
}

/** The test of a heuristic rule; a rule without a test always matches. */
export type RegistryTest =
  | { pattern: RegistryPattern }
  | { negativePattern: RegistryPattern }
  | { named: string }
  | { and: RegistryTest[] };

export interface RegistryRule {
  languages: string[];
  test?: RegistryTest;
}

export interface LanguageInfo {
  id: string;
  name: string;
  type: "programming" | "markup" | "data" | "prose";
  extensions: string[];
  filenames: string[];
  interpreters: string[];
  /** The CodeMirror mode name Linguist gives (codemirror_mode), the key for a syntax loader. */
  loader: string | null;
  /** The dialect of that mode Linguist gives (codemirror_mime_type), e.g. text/x-csrc for clike. */
  mime: string | null;
  /** The extension a new file of this language is saved with. */
  saveExtension: string | null;
  group?: string;
}

export interface Registry {
  source: { repository: string; tag: string; commit: string; license: string };
  languages: LanguageInfo[];
  popular: string[];
  namedPatterns: Record<string, RegistryPattern>;
  heuristics: { extensions: string[]; rules: RegistryRule[] }[];
}

/** The step that decided; "learned" is the user's past corrections (learning.ts). */
export type DetectedBy =
  | "override"
  | "filename"
  | "extension"
  | "shebang"
  | "heuristics"
  | "fallback"
  | "sniff"
  | "plain"
  | "learned";

export interface Detection {
  language: LanguageInfo;
  by: DetectedBy;
  /** The languages the name allowed before the choice (empty when the name gave none). */
  candidates: string[];
}

export interface DetectInput {
  /** The file's path or name; null or empty for an untitled document. */
  path?: string | null;
  /** The document's text (only the start is read). */
  text?: string;
  /** A language id the user chose; an unknown id is ignored. */
  override?: string | null;
}

/** Heuristics read at most this much text, as Linguist does (HEURISTICS_CONSIDER_BYTES). */
export const HEURISTICS_LIMIT = 50 * 1024;
/** The id of plain text, the last resort. */
export const PLAIN_TEXT = "text";

export interface Detector {
  detect(input: DetectInput): Detection;
  byId(id: string): LanguageInfo | undefined;
  languages: readonly LanguageInfo[];
}

/** The base name of a path with `/` or `\` separators. */
export function baseName(path: string): string {
  const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return cut < 0 ? path : path.slice(cut + 1);
}

/** The extensions of a base name, longest first, lowercased: "a.D.ts" -> [".d.ts", ".ts"]. A
 * leading dot is a name, not an extension: ".bashrc" has none, ".eslintrc.json" has ".json". */
export function extensionsOf(name: string): string[] {
  const lower = name.toLowerCase();
  const out: string[] = [];
  for (
    let i = lower.indexOf(".", 1);
    i > 0 && i < lower.length - 1;
    i = lower.indexOf(".", i + 1)
  ) {
    out.push(lower.slice(i));
  }
  return out;
}

/** Whether a word after `env` is an option or a `NAME=value`, not the program. */
function isEnvArgument(word: string): boolean {
  if (/^(?:-[i0uCSv]*|--\S+)$/.test(word)) return true;
  const equals = word.indexOf("=", 1);
  return equals > 0 && equals < word.length - 1;
}

/** The interpreter of a `#!` first line, as Linguist's Shebang.interpreter reads it: the
 * program's base name, after `env` and its options or variables, without a `.N` version
 * suffix ("python3.11" -> "python3"); the `sh` + `exec x "$0" "$@"` trick gives x. */
export function interpreterOf(text: string): string | null {
  if (!text.startsWith("#!")) return null;
  const newline = text.indexOf("\n");
  const line = newline < 0 ? text : text.slice(0, newline);
  const head = /^#!\s*\S+/.exec(line);
  if (!head) return null;
  let rest = line.slice(head[0].length);
  let script: string | undefined = head[0].split("/").pop();
  if (script === "env") {
    const words = rest.trimStart().split(/\s+/);
    // The last word is never skipped: it is the program, whatever it looks like.
    const at = words.findIndex((word, i) => i === words.length - 1 || !isEnvArgument(word));
    script = words[at];
    rest = words.slice(at).join(" ");
  }
  if (!script) return null;
  script = script.replace(/(\.\d+)$/, "").replace(/^#!\s*/, "");
  if (script === "sh") {
    const lines = text.split("\n").slice(0, 5);
    for (const l of lines) {
      const exec = /exec (\w+)[\s"']+\$0[\s"']+\$@/.exec(l);
      if (exec) {
        script = exec[1];
        break;
      }
    }
  }
  if (script === "osascript" && /-l\s?/.test(rest)) return null;
  return baseName(script);
}

/** A language by the first characters of the text, for a document no name identifies. */
export function sniff(text: string): string | null {
  const start = text.replace(/^\uFEFF/, "").trimStart();
  if (start === "") return null;
  if (/^<\?xml[\s?]/.test(start)) return "xml";
  if (/^<!doctype\s+html\b/i.test(start) || /^<html[\s>]/i.test(start)) return "html";
  if (start[0] === "{" || start[0] === "[") {
    const whole = start.trimEnd();
    if (whole.length <= HEURISTICS_LIMIT * 20) {
      try {
        JSON.parse(whole);
        return "json";
      } catch {
        // not JSON
      }
    }
  }
  if (/^%YAML[ \t]/.test(start) || /^---[ \t]*\r?\n/.test(start)) return "yaml";
  return null;
}

export function createDetector(registry: Registry): Detector {
  const byId = new Map(registry.languages.map((l) => [l.id, l]));
  const filenames = new Map<string, string[]>();
  const filenamesLower = new Map<string, string[]>();
  const extensions = new Map<string, string[]>();
  const interpreters = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, id: string) => {
    const list = map.get(key);
    if (!list) map.set(key, [id]);
    else if (!list.includes(id)) list.push(id);
  };
  for (const l of registry.languages) {
    for (const f of l.filenames) {
      add(filenames, f, l.id);
      add(filenamesLower, f.toLowerCase(), l.id);
    }
    for (const e of l.extensions) add(extensions, e.toLowerCase(), l.id);
    for (const i of l.interpreters) add(interpreters, i, l.id);
  }
  const popular = new Map(registry.popular.map((id, n) => [id, n]));
  const compiled = new Map<RegistryPattern, RegExp>();
  const regex = (p: RegistryPattern) => {
    let r = compiled.get(p);
    if (!r) {
      r = new RegExp(p.source, p.flags);
      compiled.set(p, r);
    }
    return r;
  };

  const passes = (test: RegistryTest, text: string): boolean => {
    if ("and" in test) return test.and.every((t) => passes(t, text));
    if ("pattern" in test) return regex(test.pattern).test(text);
    if ("negativePattern" in test) return !regex(test.negativePattern).test(text);
    const named = registry.namedPatterns[test.named];
    return named !== undefined && regex(named).test(text);
  };

  /** The languages of Linguist's first matching rule for this name, or null. */
  const heuristics = (lowerName: string, text: string): string[] | null => {
    const entry = registry.heuristics.find((h) => h.extensions.some((e) => lowerName.endsWith(e)));
    if (!entry) return null;
    const head = text.slice(0, HEURISTICS_LIMIT);
    const rule = entry.rules.find((r) => !r.test || passes(r.test, head));
    return rule ? rule.languages.filter((id) => byId.has(id)) : null;
  };

  /** Popular first, then the language whose primary extension `ext` is, then by name. */
  const pick = (ids: string[], ext: string | undefined): string => {
    const key = (id: string) => {
      const l = byId.get(id)!;
      return [
        popular.get(id) ?? Number.MAX_SAFE_INTEGER,
        ext !== undefined && l.saveExtension?.toLowerCase() === ext ? 0 : 1,
      ] as const;
    };
    return [...ids].sort((a, b) => {
      const [pa, ea] = key(a);
      const [pb, eb] = key(b);
      if (pa !== pb) return pa - pb;
      if (ea !== eb) return ea - eb;
      return byId.get(a)!.name.localeCompare(byId.get(b)!.name, "en");
    })[0];
  };

  const result = (id: string, by: DetectedBy, candidates: string[]): Detection => ({
    language: byId.get(id)!,
    by,
    candidates,
  });

  const detect = ({ path, text = "", override }: DetectInput): Detection => {
    if (override && byId.has(override)) return result(override, "override", []);
    const name = baseName(path ?? "");
    const lowerName = name.toLowerCase();

    let candidates: string[] = [];
    let ext: string | undefined;
    if (name !== "") {
      candidates = filenames.get(name) ?? filenamesLower.get(lowerName) ?? [];
      if (candidates.length === 1) return result(candidates[0], "filename", candidates);
      if (candidates.length === 0) {
        for (const e of extensionsOf(name)) {
          const found = extensions.get(e);
          if (found) {
            candidates = found;
            ext = e;
            break;
          }
        }
        if (candidates.length === 1) return result(candidates[0], "extension", candidates);
      }
    }

    const interpreter = interpreterOf(text);
    if (interpreter) {
      const langs = interpreters.get(interpreter) ?? [];
      const allowed = candidates.length ? langs.filter((id) => candidates.includes(id)) : langs;
      if (allowed.length === 1) return result(allowed[0], "shebang", candidates);
      if (allowed.length > 1 && candidates.length === 0) {
        candidates = allowed;
        return result(pick(allowed, undefined), "fallback", candidates);
      }
      if (allowed.length > 1) candidates = allowed;
    }

    if (candidates.length > 1) {
      const chosen = heuristics(lowerName, text);
      if (chosen && chosen.length === 1) return result(chosen[0], "heuristics", candidates);
      if (chosen && chosen.length > 1) return result(pick(chosen, ext), "heuristics", candidates);
      return result(pick(candidates, ext), "fallback", candidates);
    }

    const sniffed = sniff(text.slice(0, HEURISTICS_LIMIT * 20));
    if (sniffed && byId.has(sniffed)) return result(sniffed, "sniff", candidates);
    return result(PLAIN_TEXT, "plain", candidates);
  };

  return { detect, byId: (id) => byId.get(id), languages: registry.languages };
}
