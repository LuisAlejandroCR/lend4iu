// fuzzy.ts: bounded edit distance between name words, tolerant of small transcription typos
// ("Rossa" ~ "Rosa", "Martha" ~ "Marta"). No imports: shared by suggestion.ts and lexicon.ts.

/** Levenshtein distance capped at `max + 1` (enough to decide "close enough"). */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= b.length; j += 1) {
      const value = Math.min(prev[j]! + 1, row[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      row.push(value);
      best = Math.min(best, value);
    }
    if (best > max) return max + 1;
    prev = row;
  }
  return Math.min(prev[b.length]!, max + 1);
}

/** Typos a transcription may introduce: none for short tokens, one for 4–6 letters, two from 7. */
export function tolerance(token: string): number {
  return token.length < 4 ? 0 : token.length < 7 ? 1 : 2;
}

export function nearToken(heard: string, own: string): boolean {
  return heard === own || editDistance(heard, own, tolerance(own)) <= tolerance(own);
}
