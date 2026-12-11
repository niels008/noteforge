import { describe, expect, it } from "vitest";
import { clickRange, dragRange, moveRange, resizeEnd, shownEnd, snap } from "./calmath";

const h = (hours: number, mins = 0): number => hours * 60 + mins;

describe("calendar drag maths", () => {
  it("snaps to quarter hours", () => {
    expect([0, 7, 8, 22, 23, 37].map(snap)).toEqual([0, 0, 15, 15, 30, 30]);
  });
  it("a click picks one hour from the half hour above", () => {
    expect(clickRange(h(9, 44))).toEqual({ from: h(9, 30), to: h(10, 30) });
    expect(clickRange(h(10, 5))).toEqual({ from: h(10), to: h(11) });
    expect(clickRange(h(23, 50))).toEqual({ from: h(23), to: h(24) }); // never runs past midnight
    expect(clickRange(-20)).toEqual({ from: 0, to: 60 });
  });
  it("dragging selects the span between press and pointer, in either direction", () => {
    expect(dragRange(h(9, 10), h(10, 40))).toEqual({ from: h(9), to: h(10, 45) });
    expect(dragRange(h(10, 40), h(9, 10))).toEqual({ from: h(9), to: h(10, 45) });
  });
  it("a tiny drag still gives at least one step, and stays inside the day", () => {
    expect(dragRange(h(9, 2), h(9, 4))).toEqual({ from: h(9), to: h(9, 15) });
    expect(dragRange(h(23, 59), h(30))).toEqual({ from: h(23, 45), to: h(24) });
    expect(dragRange(-30, 20)).toEqual({ from: 0, to: 30 });
  });
  it("moving keeps the length and stops at the edges of the day", () => {
    expect(moveRange(h(9), h(10), 37)).toEqual({ start: h(9, 30), end: h(10, 30) });
    expect(moveRange(h(9), h(10, 30), -h(12))).toEqual({ start: 0, end: 90 });
    expect(moveRange(h(22), h(23), h(5))).toEqual({ start: h(23), end: h(24) });
  });
  it("resizing changes only the end, never above the start or past midnight", () => {
    expect(resizeEnd(h(9), h(10), 40)).toBe(h(10, 45));
    expect(resizeEnd(h(9), h(10), -h(3))).toBe(h(9, 15));
    expect(resizeEnd(h(9), h(10), h(20))).toBe(h(24));
  });
  it("an event without an end is shown as half an hour", () => {
    expect(shownEnd(h(9), null)).toBe(h(9, 30));
    expect(shownEnd(h(9), h(9, 5))).toBe(h(9, 15));
    expect(shownEnd(h(9), h(11))).toBe(h(11));
  });
});
