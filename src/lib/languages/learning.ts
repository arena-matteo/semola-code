// Learning from the user's corrections (m1-language-registry, THINK decisions 7-10). When the user
// sets a document's language by hand, the correction is remembered in language-learning.json in
// the data directory: which language they chose for this kind of file (its key: extension, file
// name or interpreter), and the words of its text, counted per language with the words that
// follow them. Detection then uses that memory (the learned step, `apply`); the same per-language
// models are used by the autocomplete (`suggest`, `following`; T32) and prepared for auto-correction
// (`nearest`, M2), not wired to the editor yet. The setting languages.learning turns it all off: no use, no
// recording, the memory kept until cleared. Only ids and counts are logged, never words.
import {
  baseName,
  extensionsOf,
  interpreterOf,
  HEURISTICS_LIMIT,
  type Detection,
  type LanguageInfo,
} from "./detect";

export const LEARNING_FILE = "language-learning.json";
export const LEARNING_SETTING = "languages.learning";
export const LEARNING_VERSION = 1;

/** Words remembered from one file, at most. */
export const WORDS_PER_FILE = 500;
/** Following words remembered for each word, at most (the most frequent stay). */
export const NEXT_PER_WORD = 20;
/** Words remembered per language, at most (the most frequent stay). */
export const WORDS_PER_LANGUAGE = 5000;
/** The share of a document's words a language's model must know to decide the learned step. */
export const LEARNED_SHARE = 0.5;
/** Steps after which the base detection is not sure: the user's usual choice may replace it. */
const UNSURE: readonly Detection["by"][] = ["fallback", "sniff", "plain"];

export interface LanguageModel {
  /** Corrections that chose this language. */
  corrections: number;
  /** For each word, the number of corrected files that contain it. */
  words: Record<string, number>;
  /** For each word, the words seen right after it, with their counts. */
  next: Record<string, Record<string, number>>;
}

export interface LearningMemory {
  version: number;
  /** For each file key, the languages the user chose for it, with counts. */
  choices: Record<string, Record<string, number>>;
  languages: Record<string, LanguageModel>;
}

export interface LearningIo {
  read(): Promise<unknown>;
  write(json: LearningMemory): Promise<void>;
}

export type LearningLog = (name: string, fields: Record<string, unknown>) => unknown;

export interface LearningCount {
  language: string;
  corrections: number;
}

export interface LanguageLearning {
  /** Reads the memory once; later calls wait for the same read. */
  load(): Promise<void>;
  enabled(): boolean;
  setEnabled(value: unknown): void;
  /** Remembers that the user chose `chosen` where detection said `detected` (off: nothing). */
  recordCorrection(key: string, detected: string, chosen: string, text: string): Promise<void>;
  /** The detection after the learned step (off, or nothing learned: `base` itself). */
  apply(key: string, text: string, base: Detection): Detection;
  /** Words of `language` starting with `prefix`, the ones seen after `previous` first. */
  suggest(language: string, prefix: string, previous?: string | null, limit?: number): string[];
  /** The words of `language` seen right after `previous`. */
  following(language: string, previous: string): string[];
  /** Whether `word` is a learned word of `language`. */
  knows(language: string, word: string): boolean;
  /** Known words of `language` at most 2 edits from `word` (none when `word` is known). */
  nearest(language: string, word: string, limit?: number): string[];
  /** The languages with corrections, most corrected first. */
  counts(): LearningCount[];
  /** Forgets one language's corrections, or all of them (`null`). */
  clear(language: string | null): Promise<void>;
}

export const emptyMemory = (): LearningMemory => ({
  version: LEARNING_VERSION,
  choices: {},
  languages: {},
});

/** The kind of file a correction applies to: its extension, else its name, else its
 * interpreter, else `none` (an untitled document without a `#!` line). */
export function learningKey(path: string | null | undefined, text: string): string {
  const name = baseName(path ?? "");
  const ext = extensionsOf(name).at(-1);
  if (ext) return `ext:${ext}`;
  if (name) return `name:${name}`;
  const interpreter = interpreterOf(text);
  return interpreter ? `interpreter:${interpreter}` : "none";
}

const WORD = /[\p{L}_$][\p{L}\p{N}_$]*/gu;

/** The words of a text (2-64 characters), in order, from its first 50 KB. */
export function wordsOf(text: string): string[] {
  const out: string[] = [];
  for (const m of text.slice(0, HEURISTICS_LIMIT).matchAll(WORD)) {
    if (m[0].length >= 2 && m[0].length <= 64) out.push(m[0]);
  }
  return out;
}

/** Optimal string alignment distance (Damerau-Levenshtein with adjacent swaps), stopping
 * early above `max`. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const rows: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    rows.push([i]);
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      if (i === 0) {
        rows[0]!.push(j);
        continue;
      }
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let d = Math.min(rows[i - 1]![j]! + 1, rows[i]![j - 1]! + 1, rows[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d = Math.min(d, rows[i - 2]![j - 2]! + 1);
      }
      rows[i]!.push(d);
      best = Math.min(best, d);
    }
    if (i > 0 && best > max) return max + 1;
  }
  return rows[a.length]![b.length]!;
}

const isCountMap = (v: unknown): v is Record<string, number> =>
  typeof v === "object" &&
  v !== null &&
  !Array.isArray(v) &&
  Object.values(v).every((n) => typeof n === "number" && Number.isFinite(n) && n > 0);

/** The memory read from disk, or an empty one when its shape or version is not this one. */
export function parseMemory(json: unknown): LearningMemory {
  const m = json as Partial<LearningMemory> | null;
  if (!m || typeof m !== "object" || m.version !== LEARNING_VERSION) return emptyMemory();
  const out = emptyMemory();
  for (const [key, counts] of Object.entries(m.choices ?? {})) {
    if (isCountMap(counts)) out.choices[key] = { ...counts };
  }
  for (const [id, model] of Object.entries(m.languages ?? {})) {
    if (!model || typeof model !== "object" || !isCountMap(model.words)) continue;
    const next: LanguageModel["next"] = {};
    for (const [w, after] of Object.entries(model.next ?? {}))
      if (isCountMap(after)) next[w] = { ...after };
    out.languages[id] = {
      corrections: typeof model.corrections === "number" ? model.corrections : 0,
      words: { ...model.words },
      next,
    };
  }
  return out;
}

/** The `limit` largest entries of a count map. */
function top(counts: Record<string, number>, limit: number): Record<string, number> {
  const entries = Object.entries(counts);
  if (entries.length <= limit) return counts;
  entries.sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  return Object.fromEntries(entries.slice(0, limit));
}

export function createLearning(
  io: LearningIo,
  log: LearningLog,
  known: (id: string) => LanguageInfo | undefined,
): LanguageLearning {
  let memory = emptyMemory();
  let on = true;
  let loading: Promise<void> | null = null;

  const save = () =>
    io.write(memory).catch((e: unknown) => {
      log("language.learning", { action: "writeFailed", error: String(e) });
    });

  const load = () =>
    (loading ??= io
      .read()
      .then((json) => {
        memory = parseMemory(json);
      })
      .catch(() => {
        memory = emptyMemory();
      }));

  const learn = (model: LanguageModel, text: string) => {
    const seen = new Set<string>();
    const words = wordsOf(text);
    let previous: string | null = null;
    for (const word of words) {
      if (!seen.has(word)) {
        if (seen.size >= WORDS_PER_FILE) break;
        seen.add(word);
        model.words[word] = (model.words[word] ?? 0) + 1;
      }
      if (previous !== null) {
        const after = (model.next[previous] ??= {});
        after[word] = (after[word] ?? 0) + 1;
        model.next[previous] = top(after, NEXT_PER_WORD);
      }
      previous = word;
    }
    const kept = top(model.words, WORDS_PER_LANGUAGE);
    if (kept !== model.words) {
      model.words = kept;
      for (const w of Object.keys(model.next)) if (!(w in kept)) delete model.next[w];
    }
  };

  const share = (words: Set<string>, id: string): number => {
    const model = memory.languages[id];
    if (!model || words.size === 0) return 0;
    let hits = 0;
    for (const w of words) if (w in model.words) hits++;
    return hits / words.size;
  };

  return {
    load,
    enabled: () => on,
    setEnabled(value) {
      on = value !== false;
    },

    async recordCorrection(key, detected, chosen, text) {
      if (!on || detected === chosen || !known(chosen)) return;
      await load();
      const choices = (memory.choices[key] ??= {});
      choices[chosen] = (choices[chosen] ?? 0) + 1;
      const model = (memory.languages[chosen] ??= { corrections: 0, words: {}, next: {} });
      model.corrections += 1;
      learn(model, text);
      log("language.learning", {
        action: "record",
        language: chosen,
        detected,
        corrections: model.corrections,
      });
      await save();
    },

    apply(key, text, base) {
      if (!on || base.by === "override") return base;
      const choices = memory.choices[key];
      if (!choices) return base;
      const chosen = Object.keys(choices).filter((id) => known(id));
      if (chosen.length === 0) return base;
      const words = new Set(wordsOf(text));
      let best: string | null = null;
      let bestShare = 0;
      for (const id of [...chosen, base.language.id]) {
        const s = share(words, id);
        if (s > bestShare) [best, bestShare] = [id, s];
      }
      const learned = (id: string): Detection =>
        id === base.language.id ? base : { ...base, language: known(id)!, by: "learned" };
      if (best !== null && bestShare >= LEARNED_SHARE) return learned(best);
      if (!UNSURE.includes(base.by)) return base;
      const usual = chosen.reduce((a, b) => (choices[b]! > choices[a]! ? b : a), chosen[0]!);
      return learned(usual);
    },

    suggest(language, prefix, previous = null, limit = 10) {
      if (!on) return [];
      const model = memory.languages[language];
      if (!model) return [];
      const after = previous ? (model.next[previous] ?? {}) : {};
      const lower = prefix.toLowerCase();
      return Object.keys(model.words)
        .filter((w) => w !== prefix && w.toLowerCase().startsWith(lower))
        .sort(
          (a, b) =>
            (after[b] ?? 0) - (after[a] ?? 0) ||
            Number(b.startsWith(prefix)) - Number(a.startsWith(prefix)) ||
            model.words[b]! - model.words[a]! ||
            (a < b ? -1 : 1),
        )
        .slice(0, limit);
    },

    following(language, previous) {
      const next = on ? memory.languages[language]?.next : undefined;
      return next && Object.hasOwn(next, previous) ? Object.keys(next[previous]!) : [];
    },

    knows(language, word) {
      const model = on ? memory.languages[language] : undefined;
      return model !== undefined && Object.hasOwn(model.words, word);
    },

    nearest(language, word, limit = 5) {
      if (!on || word.length < 3) return [];
      const model = memory.languages[language];
      if (!model || word in model.words) return [];
      return Object.keys(model.words)
        .map((w) => [w, editDistance(word, w)] as const)
        .filter(([, d]) => d <= 2)
        .sort(
          (a, b) =>
            a[1] - b[1] || model.words[b[0]]! - model.words[a[0]]! || (a[0] < b[0] ? -1 : 1),
        )
        .slice(0, limit)
        .map(([w]) => w);
    },

    counts() {
      return Object.entries(memory.languages)
        .filter(([, m]) => m.corrections > 0)
        .map(([language, m]) => ({ language, corrections: m.corrections }))
        .sort((a, b) => b.corrections - a.corrections || (a.language < b.language ? -1 : 1));
    },

    async clear(language) {
      await load();
      const corrections =
        language === null
          ? Object.values(memory.languages).reduce((n, m) => n + m.corrections, 0)
          : (memory.languages[language]?.corrections ?? 0);
      if (language === null) {
        memory = emptyMemory();
      } else {
        delete memory.languages[language];
        for (const [key, choices] of Object.entries(memory.choices)) {
          delete choices[language];
          if (Object.keys(choices).length === 0) delete memory.choices[key];
        }
      }
      log("language.learning", { action: "clear", language: language ?? "all", corrections });
      await save();
    },
  };
}
