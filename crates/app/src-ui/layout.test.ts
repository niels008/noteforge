import { describe, expect, it } from "vitest";
import { isoWeek, layoutDay } from "./layout";

const it_ = (id: string, start: number, end: number) => ({ id, start, end });
const byId = (r: { id: string; lane: number; lanes: number }[]) => Object.fromEntries(r.map((x) => [x.id, x]));

describe("layoutDay", () => {
  it("keeps non-overlapping items in a single full-width lane", () => {
    const r = byId(layoutDay([it_("a", 60, 120), it_("b", 120, 180)]));
    expect([r.a.lane, r.a.lanes, r.b.lane, r.b.lanes]).toEqual([0, 1, 0, 1]);
  });
  it("puts overlapping items side by side", () => {
    const r = byId(layoutDay([it_("a", 60, 150), it_("b", 90, 120)]));
    expect([r.a.lane, r.b.lane, r.a.lanes, r.b.lanes]).toEqual([0, 1, 2, 2]);
  });
  it("reuses a lane once its item has ended", () => {
    const r = byId(layoutDay([it_("a", 0, 60), it_("b", 30, 90), it_("c", 60, 120)]));
    expect(r.c.lane).toBe(0); // a has ended by the time c starts
    expect(r.c.lanes).toBe(2);
  });
  it("sizes separate clusters independently", () => {
    const r = byId(layoutDay([it_("a", 0, 60), it_("b", 30, 90), it_("c", 300, 360)]));
    expect(r.a.lanes).toBe(2);
    expect(r.c.lanes).toBe(1);
  });
  it("handles empty input and identical times", () => {
    expect(layoutDay([])).toEqual([]);
    const r = layoutDay([it_("a", 60, 120), it_("b", 60, 120), it_("c", 60, 120)]);
    expect(new Set(r.map((x) => x.lane)).size).toBe(3);
    expect(r.every((x) => x.lanes === 3)).toBe(true);
  });
});

describe("isoWeek", () => {
  it("matches known ISO weeks", () => {
    expect(isoWeek("2026-12-07")).toBe(50); // the week shown in the design
    expect(isoWeek("2026-01-01")).toBe(1);
    expect(isoWeek("2026-12-31")).toBe(53);
    expect(isoWeek("2027-01-03")).toBe(53);
    expect(isoWeek("2027-01-04")).toBe(1);
  });
});
