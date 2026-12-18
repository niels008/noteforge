import { describe, expect, it } from "vitest";
import { clampWidth, LIMITS } from "./resize";

describe("clampWidth", () => {
  it("keeps widths inside their limits", () => {
    expect(clampWidth("side", 10, 1600, 380)).toBe(LIMITS.side.min);
    expect(clampWidth("side", 5000, 3000, 380)).toBe(LIMITS.side.max);
    expect(clampWidth("rail", 400, 1600, 250)).toBe(400);
  });
  it("always leaves room for the page", () => {
    // 1200 window, 250 sidebar: the panel can be at most 1200 - 250 - 320 - 48 = 582
    expect(clampWidth("rail", 900, 1200, 250)).toBe(582);
  });
  it("never drops below the minimum, even in a tiny window", () => {
    expect(clampWidth("note", 800, 700, 250)).toBe(LIMITS.note.min);
  });
});
