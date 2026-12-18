// Groups feature ideas by a shared key word of their titles ("export", "sign-on"…), so twenty ideas read as a few topics.

const STOP = new Set(["with", "from", "that", "this", "have", "need", "want", "able", "into", "your", "their", "them", "more", "when", "would", "should", "could", "about", "allow", "support", "feature", "option", "per", "the", "and", "for", "our", "can"]);

const words = (s: string): string[] => [...new Set((s.toLowerCase().match(/[a-zà-ÿ]{4,}/g) ?? []).filter((w) => !STOP.has(w)))];

export interface Themed<T> { theme: string; items: T[] }

/** Ideas that share a word with at least one other idea are grouped under the most common such word; the rest go under "Other". */
export function groupThemes<T extends { title: string }>(ideas: T[]): Themed<T>[] {
  const df = new Map<string, number>();
  const ws = ideas.map((i) => words(i.title));
  for (const w of ws) for (const x of w) df.set(x, (df.get(x) ?? 0) + 1);
  const groups = new Map<string, T[]>();
  ideas.forEach((idea, k) => {
    const best = ws[k].filter((w) => (df.get(w) ?? 0) >= 2).sort((a, b) => (df.get(b)! - df.get(a)!) || b.length - a.length)[0];
    const key = best ? best[0].toUpperCase() + best.slice(1) : "Other";
    groups.set(key, [...(groups.get(key) ?? []), idea]);
  });
  return [...groups.entries()].map(([theme, items]) => ({ theme, items })).sort((a, b) => (a.theme === "Other" ? 1 : b.theme === "Other" ? -1 : b.items.length - a.items.length));
}
