// Places overlapping calendar blocks side by side. Input: items with `start` and `end` in minutes.
// Output: the same items plus `lane` (0-based column) and `lanes` (how many columns their cluster needs).
// A cluster is a run of items that overlap one another, directly or through a chain.
/** A calendar block: `start` and `end` in minutes since midnight. */
export interface DayItem { start: number; end: number }
/** The block placed in a column (`lane`, 0-based) of a cluster needing `lanes` columns. */
export type LaidOut<T extends DayItem> = T & { lane: number; lanes: number };

export function layoutDay<T extends DayItem>(items: readonly T[]): LaidOut<T>[] {
  const sorted = [...items].sort((a, b) => a.start - b.start || b.end - a.end);
  const out: LaidOut<T>[] = [];
  let cluster: (T & { lane: number })[] = [];
  let clusterEnd = -1;
  let laneEnds: number[] = [];
  const flush = () => {
    const lanes = Math.max(1, ...cluster.map((c) => c.lane + 1));
    for (const c of cluster) out.push({ ...c, lanes });
    cluster = [];
    laneEnds = [];
    clusterEnd = -1;
  };
  for (const it of sorted) {
    if (cluster.length && it.start >= clusterEnd) flush();
    let lane: number = laneEnds.findIndex((end) => end <= it.start);
    if (lane < 0) { lane = laneEnds.length; laneEnds.push(0); }
    laneEnds[lane] = it.end;
    cluster.push({ ...it, lane });
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  if (cluster.length) flush();
  return out;
}

// ISO week number (weeks start on Monday; week 1 contains the first Thursday).
export function isoWeek(dateStr: string): number {
  const [y = 0, m = 1, d = 1] = dateStr.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}
