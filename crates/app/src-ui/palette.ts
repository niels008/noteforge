// Fuzzy matching for the command palette. Returns -1 when `query` is not a subsequence of `text`,
// otherwise a score where higher is better: runs of consecutive letters and word starts score more.
export function fuzzy(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 0;
  let at = 0, score = 0, prev = -2;
  for (const ch of q) {
    if (ch === " ") continue;
    const i = t.indexOf(ch, at);
    if (i < 0) return -1;
    score += (i === prev + 1 ? 5 : 1) + (i === 0 || " -_/".includes(t.charAt(i - 1)) ? 3 : 0);
    prev = i;
    at = i + 1;
  }
  if (t.includes(q)) score += 10;
  return score - t.length * 0.01;
}

// Filters and ranks palette entries ({ label, ... }) for a query; keeps the original order for ties.
export function rank<T extends { label: string }>(entries: readonly T[], query: string, limit = 50): T[] {
  return entries
    .map((e, i) => ({ e, i, s: fuzzy(query, e.label) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.e);
}

/** The words around the first match of q in text, for showing why a result matched. */
export function snippet(text: string, q: string, width = 90): string {
  const flat = text.replace(/\s+/g, " ").trim();
  const at = flat.toLowerCase().indexOf(q.trim().toLowerCase());
  if (at < 0) return flat.slice(0, width);
  const from = Math.max(0, at - 25);
  return (from > 0 ? "…" : "") + flat.slice(from, from + width) + (from + width < flat.length ? "…" : "");
}
