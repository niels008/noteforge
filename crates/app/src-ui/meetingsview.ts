// Filtering and grouping of the meetings overview (pure, so it can be tested).
import type { MeetingRow } from "./bindings/MeetingRow";

export interface MeetingFilter { query: string; customer: string; tag: string; }

/** The day of a meeting as YYYY-MM-DD: when it was recorded, else when the note last changed. */
export function dayOf(m: MeetingRow): string {
  const r = /^(\d{4}-\d{2}-\d{2})/.exec(m.recorded);
  if (r) return r[1]!;
  const d = new Date(Number(m.updated_ms));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Meetings matching the search text (title, calendar event), the customer name and a tag id. */
export function filterMeetings(rows: MeetingRow[], f: MeetingFilter, customerOf: (m: MeetingRow) => string): MeetingRow[] {
  const q = f.query.trim().toLowerCase();
  return rows.filter((m) =>
    (!q || m.title.toLowerCase().includes(q) || (m.calendar_event ?? "").toLowerCase().includes(q) || customerOf(m).toLowerCase().includes(q))
    && (!f.customer || customerOf(m) === f.customer)
    && (!f.tag || m.tags.includes(f.tag)));
}

/** Newest first, grouped by month ("2026-12"). */
export function groupByMonth(rows: MeetingRow[]): { month: string; rows: MeetingRow[] }[] {
  const sorted = [...rows].sort((a, b) => (dayOf(b) + b.recorded).localeCompare(dayOf(a) + a.recorded) || Number(b.updated_ms) - Number(a.updated_ms));
  const out: { month: string; rows: MeetingRow[] }[] = [];
  for (const m of sorted) {
    const month = dayOf(m).slice(0, 7);
    const last = out[out.length - 1];
    if (last && last.month === month) last.rows.push(m); else out.push({ month, rows: [m] });
  }
  return out;
}

export const monthName = (month: string) => new Date(`${month}-01T12:00:00`).toLocaleString("en-GB", { month: "long", year: "numeric" });
