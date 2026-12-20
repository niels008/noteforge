// Filtering and grouping of the meetings overview (pure, so it can be tested).
import type { MeetingRow } from "./bindings/MeetingRow";

export interface MeetingFilter { query: string; customer: string; tag: string; }

/** The recording stamp written into new meeting notes: local "YYYY-MM-DD HH:MM". */
export function nowLabel(d: Date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** When a meeting was recorded: from its stamp ("2026-12-18 10:00"), else the time its note last changed. */
export function recordedAt(m: MeetingRow): Date {
  const r = /^(\d{4})-(\d{2})-(\d{2})(?: (\d{2}):(\d{2}))?/.exec(m.recorded);
  if (r) return new Date(Number(r[1]), Number(r[2]) - 1, Number(r[3]), Number(r[4] ?? 12), Number(r[5] ?? 0));
  return new Date(Number(m.updated_ms));
}

/** The day of a meeting as YYYY-MM-DD. */
export function dayOf(m: MeetingRow): string {
  const d = recordedAt(m);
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

/** Newest first, grouped by day ("2026-12-18"). */
export function groupByDay(rows: MeetingRow[]): { day: string; rows: MeetingRow[] }[] {
  const sorted = [...rows].sort((a, b) => recordedAt(b).getTime() - recordedAt(a).getTime() || Number(b.updated_ms) - Number(a.updated_ms));
  const out: { day: string; rows: MeetingRow[] }[] = [];
  for (const m of sorted) {
    const day = dayOf(m);
    const last = out[out.length - 1];
    if (last && last.day === day) last.rows.push(m); else out.push({ day, rows: [m] });
  }
  return out;
}

/** "Fri, Dec 18", with the year when it is not this year. */
export function dayHeading(day: string, now: Date = new Date()): string {
  const d = new Date(`${day}T12:00:00`);
  const base = d.toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
  return d.getFullYear() === now.getFullYear() ? base : `${base}, ${d.getFullYear()}`;
}

/** "10:00 AM" for a recording that has a time; empty for a note without a stamp. */
export function timeOf(m: MeetingRow): string {
  if (!/\d{2}:\d{2}/.test(m.recorded)) return "";
  const d = recordedAt(m);
  return `${d.getHours() % 12 || 12}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`;
}

/** Up to two capital letters for a name ("Harbor Logistics" gives "HL"). */
export function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join("");
}

/** What the first line of a recorded meeting note says ("> Recorded 2026-12-18 10:00 · 41 min · …"), or null for any other note. */
export function meetingHead(body: string): { recorded: string; minutes: number | null; calendar: string | null } | null {
  const first = body.split("\n", 1)[0] ?? "";
  if (!first.startsWith("> Recorded ")) return null;
  const parts = first.slice("> Recorded ".length).split(" · ");
  const mins = /^(\d+) min$/.exec((parts[1] ?? "").trim());
  const cal = body.split("\n").slice(0, 6).find((l) => l.startsWith("> Calendar event: "));
  return { recorded: (parts[0] ?? "").trim(), minutes: mins ? Number(mins[1]) : null, calendar: cal ? cal.slice("> Calendar event: ".length).trim() : null };
}
