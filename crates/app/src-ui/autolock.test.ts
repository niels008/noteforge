import { describe, expect, it } from "vitest";
import { clampAutolock, shouldLock } from "./autolock";

describe("auto-lock", () => {
  it("locks only after the idle time", () => {
    expect(shouldLock(14 * 60_000, 15, false)).toBe(false);
    expect(shouldLock(15 * 60_000, 15, false)).toBe(true);
  });
  it("never locks when off or busy", () => {
    expect(shouldLock(10 ** 9, 0, false)).toBe(false);
    expect(shouldLock(10 ** 9, 15, true)).toBe(false);
  });
  it("falls back to the default for unknown values", () => {
    expect(clampAutolock("7")).toBe(15);
    expect(clampAutolock(30)).toBe(30);
    expect(clampAutolock(0)).toBe(0);
  });
});
