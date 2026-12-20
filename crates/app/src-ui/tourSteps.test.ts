import { describe, expect, it } from "vitest";
import { TOUR_STEPS } from "./tourSteps";

describe("the first-run tour", () => {
  it("starts and ends on a centred card", () => { expect(TOUR_STEPS[0]!.target).toBeUndefined(); expect(TOUR_STEPS.at(-1)!.target).toBeUndefined(); });
  it("has a title and a short text on every step", () => { for (const s of TOUR_STEPS) { expect(s.title.length).toBeGreaterThan(2); expect(s.text.length).toBeGreaterThan(20); expect(s.text.length).toBeLessThan(260); } });
  it("points only at things that exist in the window", () => {
    const known = ["Today", "Notes", "Meetings", "Product"];
    for (const s of TOUR_STEPS.filter((x) => x.target)) {
      const label = /aria-label="([^"]+)"/.exec(s.target!)?.[1];
      if (label) expect(known).toContain(label); else expect(["#searchbar", "#tb-vault"]).toContain(s.target);
    }
  });
});
