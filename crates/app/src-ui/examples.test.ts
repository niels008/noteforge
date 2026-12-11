import { describe, expect, it } from "vitest";
import { addDays } from "./dates";
import { EVENTS, TASKS } from "./exampledata";

describe("example data", () => {
  it("only uses values the backend accepts", () => {
    const statuses = ["todo", "doing", "waiting", "done"];
    for (const [title, offset, time, priority, status, , subs] of TASKS) {
      expect(title.trim()).not.toBe("");
      expect(statuses).toContain(status);
      expect(priority).toBeGreaterThanOrEqual(0); expect(priority).toBeLessThanOrEqual(3);
      if (time) { expect(/^([01]\d|2[0-3]):[0-5]\d$/.test(time)).toBe(true); expect(offset).not.toBeNull(); } // a time needs a date
      for (const s of subs) expect(s.trim()).not.toBe("");
    }
    for (const [title, , start, end] of EVENTS) {
      expect(title.trim()).not.toBe("");
      if (start === null) expect(end).toBeNull(); // an end needs a start
      else { expect(end).not.toBeNull(); expect(/^\d\d:\d\d$/.test(start) && /^\d\d:\d\d$/.test(end ?? "")).toBe(true); expect((end ?? "") > start).toBe(true); }
    }
  });
  it("covers every page: overdue, today, tomorrow, later, inbox, done, all-day and timed", () => {
    const offsets = TASKS.map((t) => t[1]);
    expect(offsets.some((o) => o !== null && o < 0)).toBe(true);
    expect(offsets).toContain(0); expect(offsets).toContain(1);
    expect(offsets.some((o) => o !== null && o >= 7)).toBe(true);
    expect(offsets).toContain(null);
    expect(TASKS.some((t) => t[4] === "done" && t[1] !== null && t[1] < 0)).toBe(true);
    expect(EVENTS.some((e) => e[2] === null)).toBe(true);
    expect(EVENTS.some((e) => e[1] === 0 && e[2])).toBe(true);
  });
  it("offsets are real dates, including across a month end", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    for (const o of [...TASKS.map((t) => t[1]), ...EVENTS.map((e) => e[1])].filter((o): o is number => o !== null)) {
      expect(/^\d{4}-\d{2}-\d{2}$/.test(addDays("2026-12-10", o))).toBe(true);
    }
  });
});
