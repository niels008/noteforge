// Quick Add: turn a line like "new event tomorrow 10:00 Design meeting #work !high" into a structured
// item. Pure and deterministic: today's date is passed in. Recognised pieces are reported as tokens
// (with character offsets) so the UI can highlight them; everything else becomes the title.

import { addDays, diffDays, fromMinutes, toMinutes, weekdayIndex } from "./dates";

const DAYS: Readonly<Record<string, number>> = { sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6 };
const MONTHS: Readonly<Record<string, number>> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11,
  january: 0, february: 1, march: 2, april: 3, june: 5, july: 6, august: 7, september: 8, october: 9, november: 10, december: 11 };
const KINDS: Readonly<Record<string, QuickKind>> = { task: "task", todo: "task", event: "event", meeting: "event", note: "note" };
const VERBS = new Set(["new", "add", "create"]);
const PRIORITY: Readonly<Record<string, Priority>> = { "!": 2, "!!": 3, "!!!": 3, "!low": 1, "!med": 2, "!medium": 2, "!high": 3, "!urgent": 3 };

/** What a recognised piece of the line is: the leading verb/kind word, a priority, a tag, a time or a date. */
export type TokenType = "kind" | "priority" | "tag" | "time" | "date";
export type QuickKind = "task" | "event" | "note";
/** 1 = low, 2 = medium, 3 = high; 0 = none given. */
export type Priority = 0 | 1 | 2 | 3;
/** A recognised piece of the line, as character offsets into the input. */
export interface Token { start: number; end: number; type: TokenType }
/** The structured result: dates are "YYYY-MM-DD", times "HH:MM". */
export interface QuickAdd {
  kind: QuickKind | null;
  title: string;
  date: string | null;
  time: string | null;
  end: string | null;
  priority: Priority;
  tags: string[];
  tokens: Token[];
}
interface Word { text: string; start: number; end: number; type: TokenType | null }

const iso = (y: number, m: number, d: number): string => `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const valid = (y: number, m: number, d: number): boolean => { const t = new Date(y, m, d); return t.getFullYear() === y && t.getMonth() === m && t.getDate() === d; };

// The next date strictly after `today` that falls on weekday `wd` (0 = Sunday).
function nextWeekday(today: string, wd: number): string {
  const delta = (wd - weekdayIndex(today) + 7) % 7;
  return addDays(today, delta === 0 ? 7 : delta);
}

function clock(word: string): number | null {
  let m = /^(\d{1,2}):(\d{2})$/.exec(word);
  if (m) return +m[1] <= 23 && +m[2] <= 59 ? +m[1] * 60 + +m[2] : null;
  m = /^(\d{1,2})(?::(\d{2}))?(am|pm)$/i.exec(word);
  if (m) {
    const h = +m[1], min = m[2] ? +m[2] : 0;
    if (h < 1 || h > 12 || min > 59) return null;
    return ((h % 12) + (m[3].toLowerCase() === "pm" ? 12 : 0)) * 60 + min;
  }
  return word.toLowerCase() === "noon" ? 720 : null;
}

export function parse(text: string, today: string): QuickAdd {
  const words: Word[] = [];
  for (const m of text.matchAll(/\S+/g)) words.push({ text: m[0], start: m.index ?? 0, end: (m.index ?? 0) + m[0].length, type: null });
  const out: QuickAdd = { kind: null, title: "", date: null, time: null, end: null, priority: 0, tags: [], tokens: [] };
  const mark = (from: number, to: number, type: TokenType): void => { for (let k = from; k < to; k++) words[k].type = type; };

  for (let i = 0; i < words.length; i++) {
    const w = words[i], lower = w.text.toLowerCase().replace(/[,.]$/, "");
    const next = words[i + 1]?.text.toLowerCase().replace(/[,.]$/, "");
    const next2 = words[i + 2]?.text.toLowerCase().replace(/[,.]$/, "");
    if (w.type) continue;

    if (i === 0 && VERBS.has(lower)) { mark(i, i + 1, "kind"); continue; }
    if (!out.kind && KINDS[lower] && (i === 0 || words[i - 1].type === "kind")) { out.kind = KINDS[lower]; mark(i, i + 1, "kind"); continue; }
    if (PRIORITY[lower] !== undefined) { out.priority = PRIORITY[lower]; mark(i, i + 1, "priority"); continue; }
    if (/^#[\w-]+$/.test(w.text)) { out.tags.push(w.text.slice(1)); mark(i, i + 1, "tag"); continue; }

    // time ranges and single times, optionally introduced by "at"
    if (out.time === null) {
      const at = lower === "at" && next && (clock(next) !== null || /^\d{1,2}:\d{2}-\d{1,2}:\d{2}$/.test(next));
      const j = at ? i + 1 : i;
      const word = words[j].text.toLowerCase().replace(/[,.]$/, "");
      const range = /^(\d{1,2}:\d{2})-(\d{1,2}:\d{2})$/.exec(word);
      const t1 = range ? clock(range[1] ?? "") : null, t2 = range ? clock(range[2] ?? "") : null;
      if (range && t1 !== null && t2 !== null && t2 > t1) {
        out.time = fromMinutes(t1);
        out.end = fromMinutes(t2);
        mark(i, j + 1, "time");
        i = j;
        continue;
      }
      const c = clock(word);
      if (c !== null && !(at === false && /^\d+$/.test(word))) {
        out.time = fromMinutes(c);
        mark(i, j + 1, "time");
        i = j;
        continue;
      }
    }

    // dates
    if (out.date === null) {
      const prefix = lower === "on" || lower === "due" || lower === "by";
      const j = prefix ? i + 1 : i;
      const word = words[j]?.text.toLowerCase().replace(/[,.]$/, "");
      const after = words[j + 1]?.text.toLowerCase().replace(/[,.]$/, "");
      const after2 = words[j + 2]?.text.toLowerCase().replace(/[,.]$/, "");
      let date: string | null = null, used = 0;
      if (word === "today") { date = today; used = 1; }
      else if (word === "tomorrow" || word === "tmr") { date = addDays(today, 1); used = 1; }
      else if (word === "next" && DAYS[after] !== undefined) { date = nextWeekday(today, DAYS[after]); used = 2; }
      else if (word === "next" && after === "week") { date = addDays(today, 7); used = 2; }
      else if (DAYS[word] !== undefined) { date = nextWeekday(today, DAYS[word]); used = 1; }
      else if (word === "in" && /^\d+$/.test(after || "") && /^(day|days|week|weeks)$/.test(after2 || "")) {
        date = addDays(today, +after * (after2.startsWith("week") ? 7 : 1));
        used = 3;
      } else if (/^\d{4}-\d{2}-\d{2}$/.test(word || "")) {
        const [y, m, d] = word.split("-").map(Number);
        if (valid(y, m - 1, d)) { date = word; used = 1; }
      } else if (MONTHS[word] !== undefined && /^\d{1,2}$/.test(after || "")) {
        date = monthDay(today, MONTHS[word], +after); used = date ? 2 : 0;
      } else if (/^\d{1,2}$/.test(word || "") && MONTHS[after] !== undefined) {
        date = monthDay(today, MONTHS[after], +word); used = date ? 2 : 0;
      }
      if (date) {
        mark(i, j + used, "date");
        out.date = date;
        i = j + used - 1;
        continue;
      }
    }
    void next2;
  }

  out.tokens = words.flatMap(({ start, end, type }) => (type ? [{ start, end, type }] : []));
  out.title = words.filter((w) => !w.type).map((w) => w.text).join(" ");
  if (!out.kind) out.kind = "task";
  if (out.kind === "event" && !out.date) out.date = today;
  return out;
}

// A month and day with no year means the next time that date comes round (this year, else next).
function monthDay(today: string, month: number, day: number): string | null {
  const year = Number(today.slice(0, 4));
  if (!valid(year, month, day)) return null;
  const thisYear = iso(year, month, day);
  if (thisYear >= today) return thisYear;
  return valid(year + 1, month, day) ? iso(year + 1, month, day) : null;
}

// Event end defaults to one hour after the start when only a start was typed.
export function defaultEnd(start: string | null | undefined): string | null {
  return start ? fromMinutes(Math.min(toMinutes(start) + 60, 23 * 60 + 59)) : null;
}

export { diffDays as _diffDays };
