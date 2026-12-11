import { describe, expect, it } from "vitest";
import { DEFAULT_ZOOM, MAX_ZOOM, MIN_ZOOM, clampZoom, savedZoom, stepZoom } from "./zoom";

describe("zoom", () => {
  it("clamps and rounds", () => {
    expect(clampZoom(5)).toBe(MAX_ZOOM);
    expect(clampZoom(0.1)).toBe(MIN_ZOOM);
    expect(clampZoom("0.9")).toBe(0.9);
    expect(clampZoom("nonsense")).toBe(DEFAULT_ZOOM);
    expect(clampZoom(0.8500001)).toBe(0.85);
  });
  it("steps without float drift and stops at the ends", () => {
    let z = DEFAULT_ZOOM;
    for (let i = 0; i < 3; i++) z = stepZoom(z, 1);
    expect(z).toBe(1);
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
  });
  it("reads the saved value, defaulting when absent or broken", () => {
    const store = (v: string | null) => ({ getItem: () => v });
    expect(savedZoom(store(null))).toBe(DEFAULT_ZOOM);
    expect(savedZoom(store("1.1"))).toBe(1.1);
    expect(savedZoom(store("x"))).toBe(DEFAULT_ZOOM);
  });
});
