// Fuzzy matcher of the command palette (m1-command-palette, THINK decision 5; owner decision: our
// own, no dependency). The query's letters must appear in the text in order, case-insensitive;
// spaces in the query are ignored. Among all the ways to match, the best score wins: a bonus for
// the start of the text, for the start of a word and for letters next to the previous match, a
// small penalty for each letter skipped. The matched positions are returned for highlighting.

export interface FuzzyMatch {
  score: number;
  /** Indexes in the text of the matched letters, ascending. */
  positions: number[];
}

const MATCH = 1;
const START_BONUS = 8;
const WORD_BONUS = 6;
const CONSECUTIVE_BONUS = 5;
const GAP_PENALTY = 0.2;
const MAX_GAP_PENALTY = 3;

function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true;
  const previous = text[index - 1]!;
  const current = text[index]!;
  if (/[\s:._\-/()]/.test(previous)) return true;
  // camelCase: a capital after a lowercase letter.
  return (
    previous !== previous.toUpperCase() &&
    current !== current.toLowerCase() &&
    current === current.toUpperCase()
  );
}

export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const q = [...query.toLowerCase()].filter((c) => !/\s/.test(c));
  if (q.length === 0) return { score: 0, positions: [] };
  const lower = text.toLowerCase();
  const n = lower.length;
  if (q.length > n) return null;
  // best[i][j]: best score with q[i] matched at text index j (NaN: impossible).
  const best: number[][] = q.map(() => new Array<number>(n).fill(Number.NaN));
  const from: number[][] = q.map(() => new Array<number>(n).fill(-1));
  for (let i = 0; i < q.length; i++) {
    for (let j = i; j < n; j++) {
      if (lower[j] !== q[i]) continue;
      let bonus = MATCH;
      if (j === 0) bonus += START_BONUS;
      if (isWordStart(text, j)) bonus += WORD_BONUS;
      if (i === 0) {
        best[i]![j] = bonus - Math.min(j * GAP_PENALTY, MAX_GAP_PENALTY);
        continue;
      }
      for (let k = i - 1; k < j; k++) {
        const previous = best[i - 1]![k]!;
        if (Number.isNaN(previous)) continue;
        const step =
          k === j - 1 ? CONSECUTIVE_BONUS : -Math.min((j - k - 1) * GAP_PENALTY, MAX_GAP_PENALTY);
        const score = previous + bonus + step;
        if (Number.isNaN(best[i]![j]!) || score > best[i]![j]!) {
          best[i]![j] = score;
          from[i]![j] = k;
        }
      }
    }
  }
  const last = q.length - 1;
  let end = -1;
  for (let j = 0; j < n; j++) {
    const score = best[last]![j]!;
    if (!Number.isNaN(score) && (end < 0 || score > best[last]![end]!)) end = j;
  }
  if (end < 0) return null;
  const positions: number[] = [];
  for (let i = last, j = end; i >= 0; j = from[i]![j]!, i--) positions.unshift(j);
  return { score: best[last]![end]!, positions };
}

export interface Rankable {
  id: string;
  /** What can be matched, the shown one first (e.g. the translated title, then the English one). */
  labels: readonly string[];
}

export interface Ranked {
  id: string;
  score: number;
  /** Which label matched best, and where. */
  label: number;
  positions: number[];
}

/**
 * The items matching `query`, best first. Ties, and every item when the query is empty, go in
 * this order: recently used first (most recent first), then by the first label.
 */
export function rank(
  items: readonly Rankable[],
  query: string,
  recent: readonly string[] = [],
): Ranked[] {
  const recency = (id: string) => {
    const index = recent.indexOf(id);
    return index < 0 ? Number.POSITIVE_INFINITY : index;
  };
  const results: (Ranked & { first: string })[] = [];
  for (const item of items) {
    let found: Ranked | null = null;
    item.labels.forEach((text, label) => {
      const match = fuzzyMatch(query, text);
      if (match && (!found || match.score > found.score)) {
        found = { id: item.id, score: match.score, label, positions: match.positions };
      }
    });
    if (found) results.push({ ...(found as Ranked), first: item.labels[0] ?? "" });
  }
  results.sort(
    (a, b) => b.score - a.score || recency(a.id) - recency(b.id) || a.first.localeCompare(b.first),
  );
  return results.map(({ id, score, label, positions }) => ({ id, score, label, positions }));
}
