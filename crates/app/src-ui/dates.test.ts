import { describe, expect, it } from "vitest";
import { addDays, dayLabel, diffDays, fromMinutes, isOverdue, monthGrid, shortDate, startOfWeek, timeLabel, timeLeft, toMinutes, ymd } from "./dates";

describe("dates", () => {
  it("adds days across month and year ends", () => {
    expect(addDays("2026-10-29", 3)).toBe("2026-11-01");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("counts whole days even over a daylight-saving change", () => {
    expect(diffDays("2026-03-28", "2026-03-30")).toBe(2);
    expect(diffDays("2026-10-24", "2026-10-26")).toBe(2);
    expect(diffDays("2026-10-29", "2026-10-29")).toBe(0);
    expect(diffDays("2026-10-30", "2026-10-29")).toBe(-1);
  });
  it("finds the start of the week", () => {
    expect(startOfWeek("2026-10-29")).toBe("2026-10-26"); // Thursday -> Monday
    expect(startOfWeek("2026-10-26")).toBe("2026-10-26");
    expect(startOfWeek("2026-10-29", 0)).toBe("2026-10-25"); // Sunday start
  });
  it("labels days relative to today", () => {
    const t = "2026-10-29"; // a Thursday
    expect(dayLabel("2026-10-29", t)).toBe("Today");
    expect(dayLabel("2026-10-30", t)).toBe("Tomorrow");
    expect(dayLabel("2026-10-28", t)).toBe("Yesterday");
    expect(dayLabel("2026-11-01", t)).toBe("Sunday");
    expect(dayLabel("2026-11-05", t)).toBe("Thu, Nov 5");
    expect(shortDate("2026-10-31")).toBe("Sat, Oct 31");
  });
  it("formats and converts times", () => {
    expect(timeLabel("07:30")).toBe("7:30");
    expect(timeLabel("17:00")).toBe("17:00");
    expect(timeLabel(null)).toBe("");
    expect(toMinutes("10:05")).toBe(605);
    expect(fromMinutes(605)).toBe("10:05");
  });
  it("builds month grids of whole weeks", () => {
    const weeks = monthGrid(2026, 9); // October 2026
    expect(weeks.every((w) => w.length === 7)).toBe(true);
    expect(weeks[0][0]).toBe("2026-09-28");
    expect(weeks.flat()).toContain("2026-10-31");
    expect((weeks.at(-1)?.at(-1) ?? "") >= "2026-10-31").toBe(true);
  });
  it("knows what is overdue", () => {
    const now = new Date(2026, 9, 29, 12, 0);
    expect(isOverdue("2026-10-28", null, now)).toBe(true);
    expect(isOverdue("2026-10-29", "07:30", now)).toBe(true);
    expect(isOverdue("2026-10-29", "16:00", now)).toBe(false);
    expect(isOverdue("2026-10-29", null, now)).toBe(false);
    expect(isOverdue("2026-10-30", "01:00", now)).toBe(false);
    expect(isOverdue(null, null, now)).toBe(false);
  });
  it("says how long is left", () => {
    const now = new Date(2026, 9, 29, 12, 0);
    expect(timeLeft("2026-10-30", "06:00", now)).toBe("18h left");
    expect(timeLeft("2026-10-31", "12:00", now)).toBe("2d left");
    expect(timeLeft("2026-10-30", null, now)).toBe("1d left");
    expect(timeLeft("2026-10-29", "07:30", now)).toBeNull();
    expect(timeLeft(null, null, now)).toBeNull();
  });
  it("formats a Date", () => {
    expect(ymd(new Date(2026, 0, 5))).toBe("2026-01-05");
  });
});
