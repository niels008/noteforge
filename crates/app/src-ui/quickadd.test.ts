import { describe, expect, it } from "vitest";
import { defaultEnd, parse } from "./quickadd";

const TODAY = "2026-10-29"; // a Thursday

describe("quick add", () => {
  it("parses the example from the design", () => {
    const p = parse("new event tomorrow 10:00 Design meeting", TODAY);
    expect(p).toMatchObject({ kind: "event", title: "Design meeting", date: "2026-10-30", time: "10:00" });
    expect(p.tokens.map((t) => t.type)).toEqual(["kind", "kind", "date", "time"]);
  });
  it("defaults to a task and keeps the whole text as the title", () => {
    expect(parse("Buy milk", TODAY)).toMatchObject({ kind: "task", title: "Buy milk", date: null, time: null });
  });
  it("understands dates", () => {
    const d = (s: string) => parse(s + " x", TODAY).date;
    expect(d("today")).toBe("2026-10-29");
    expect(d("tomorrow")).toBe("2026-10-30");
    expect(d("friday")).toBe("2026-10-30");
    expect(d("thursday")).toBe("2026-11-05"); // same weekday means next week
    expect(d("next mon")).toBe("2026-11-02");
    expect(d("next week")).toBe("2026-11-05");
    expect(d("in 3 days")).toBe("2026-11-01");
    expect(d("in 2 weeks")).toBe("2026-11-12");
    expect(d("2026-12-24")).toBe("2026-12-24");
    expect(d("oct 31")).toBe("2026-10-31");
    expect(d("5 nov")).toBe("2026-11-05");
    expect(d("oct 1")).toBe("2027-10-01"); // already past this year
    expect(d("on friday")).toBe("2026-10-30");
  });
  it("rejects impossible dates instead of guessing", () => {
    expect(parse("feb 30 x", TODAY).date).toBeNull();
    expect(parse("2026-13-01 x", TODAY).date).toBeNull();
  });
  it("understands times and ranges", () => {
    const t = (s: string) => parse(s, TODAY);
    expect(t("call 9am").time).toBe("09:00");
    expect(t("call 5:30pm").time).toBe("17:30");
    expect(t("call at 14:15").time).toBe("14:15");
    expect(t("call 12am").time).toBe("00:00");
    expect(t("lunch noon").time).toBe("12:00");
    expect(t("meet 10:00-11:30 team")).toMatchObject({ time: "10:00", end: "11:30", title: "meet team" });
    expect(t("call 25:00").time).toBeNull();
    expect(t("call 13pm").time).toBeNull();
  });
  it("does not mistake plain numbers for times", () => {
    expect(parse("Pushups 100", TODAY)).toMatchObject({ time: null, title: "Pushups 100" });
    expect(parse("read 3 chapters", TODAY).time).toBeNull();
  });
  it("collects tags and priority", () => {
    const p = parse("Review PR #work #code !high", TODAY);
    expect(p).toMatchObject({ title: "Review PR", tags: ["work", "code"], priority: 3 });
    expect(parse("x !low", TODAY).priority).toBe(1);
    expect(parse("x !!", TODAY).priority).toBe(3);
  });
  it("picks the kind from the first words only", () => {
    expect(parse("Write a note about events", TODAY).kind).toBe("task");
    expect(parse("note ideas for launch", TODAY)).toMatchObject({ kind: "note", title: "ideas for launch" });
    expect(parse("add task call mum friday", TODAY)).toMatchObject({ kind: "task", title: "call mum", date: "2026-10-30" });
  });
  it("gives events a date and reports token offsets", () => {
    const p = parse("event Standup 9:30", TODAY);
    expect(p.date).toBe(TODAY);
    const text = "event Standup 9:30";
    expect(p.tokens.map((t) => text.slice(t.start, t.end))).toEqual(["event", "9:30"]);
  });
  it("handles empty and whitespace input", () => {
    expect(parse("", TODAY)).toMatchObject({ kind: "task", title: "" });
    expect(parse("   ", TODAY).title).toBe("");
  });
  it("defaults an event to one hour", () => {
    expect(defaultEnd("10:00")).toBe("11:00");
    expect(defaultEnd("23:30")).toBe("23:59");
    expect(defaultEnd(null)).toBeNull();
  });
});
