import { describe, expect, it } from "vitest";
import type { MeetingRow } from "./bindings/MeetingRow";
import { dayOf, filterMeetings, groupByMonth } from "./meetingsview";

const row = (id: string, recorded: string, title = id, tags: string[] = [], updated_ms = 0): MeetingRow =>
  ({ id, title, updated_ms, tags, book: null, recorded, minutes: 10, has_summary: true, transcript_lines: 5, calendar_event: null });

describe("meetings overview", () => {
  const rows = [row("a", "2026-11-30 10:00", "Review"), row("b", "2026-12-18 09:00", "Sprint planning", ["t1"]), row("c", "2026-12-20 16:30", "Call with Bakkerij", ["t2"])];
  const customerOf = (m: MeetingRow) => (m.id === "c" ? "Bakkerij Van Dijk" : "");

  it("groups newest first by month", () => {
    const g = groupByMonth(rows);
    expect(g.map((x) => x.month)).toEqual(["2026-12", "2026-11"]);
    expect(g[0]!.rows.map((m) => m.id)).toEqual(["c", "b"]);
  });
  it("filters by text, customer and tag", () => {
    expect(filterMeetings(rows, { query: "sprint", customer: "", tag: "" }, customerOf).map((m) => m.id)).toEqual(["b"]);
    expect(filterMeetings(rows, { query: "", customer: "Bakkerij Van Dijk", tag: "" }, customerOf).map((m) => m.id)).toEqual(["c"]);
    expect(filterMeetings(rows, { query: "", customer: "", tag: "t1" }, customerOf).map((m) => m.id)).toEqual(["b"]);
    expect(filterMeetings(rows, { query: "van dijk", customer: "", tag: "" }, customerOf).map((m) => m.id)).toEqual(["c"]);
  });
  it("uses the change time for a note without a recording date", () => {
    expect(dayOf(row("x", "", "x", [], new Date(2026, 0, 5, 12).getTime()))).toBe("2026-01-05");
  });
});
