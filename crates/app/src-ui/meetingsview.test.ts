import { describe, expect, it } from "vitest";
import type { MeetingRow } from "./bindings/MeetingRow";
import { meetingHead, nowLabel, recordedAt, dayHeading, dayOf, filterMeetings, groupByDay, initials, timeOf } from "./meetingsview";

const row = (id: string, recorded: string, title = id, tags: string[] = [], updated_ms = 0): MeetingRow =>
  ({ id, title, updated_ms, tags, book: null, recorded, minutes: 10, has_summary: true, transcript_lines: 5, calendar_event: null });

describe("meetings overview", () => {
  const rows = [row("a", "2026-11-30 10:00", "Review"), row("b", "2026-12-18 09:00", "Sprint planning", ["t1"]), row("c", "2026-12-20 16:30", "Call with Bakkerij", ["t2"])];
  const customerOf = (m: MeetingRow) => (m.id === "c" ? "Bakkerij Van Dijk" : "");

  it("groups newest first by day", () => {
    const g = groupByDay([...rows, row("d", "2026-12-20 08:00", "Standup")]);
    expect(g.map((x) => x.day)).toEqual(["2026-12-20", "2026-12-18", "2026-11-30"]);
    expect(g[0]!.rows.map((m) => m.id)).toEqual(["c", "d"].sort((a, b) => (a === "c" ? -1 : 1)));
  });
  it("writes headings and times the way the list shows them", () => {
    expect(dayHeading("2026-12-18", new Date(2026, 11, 20))).toBe("Fri, Dec 18");
    expect(dayHeading("2025-12-18", new Date(2026, 11, 20))).toBe("Thu, Dec 18, 2025");
    expect(timeOf(row("x", "2026-12-18 14:30"))).toBe("2:30 PM");
    expect(timeOf(row("x", "2026-12-18 00:05"))).toBe("12:05 AM");
    expect(timeOf(row("x", ""))).toBe("");
    expect(initials("Harbor Logistics")).toBe("HL");
    expect(initials("delta")).toBe("D");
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

  it("reads the head of a recorded note and writes new stamps", () => {
    expect(meetingHead("> Recorded 2026-12-18 10:00 · 41 min · transcribed\n> Calendar event: Sprint\n\n## Summary")).toEqual({ recorded: "2026-12-18 10:00", minutes: 41, calendar: "Sprint" });
    expect(meetingHead("My own note")).toBeNull();
    expect(nowLabel(new Date(2026, 11, 8, 9, 5))).toBe("2026-12-08 09:05");
    expect(recordedAt(row("x", "2026-12-18 10:00")).getHours()).toBe(10);
  });
});
