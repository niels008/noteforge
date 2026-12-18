import { describe, expect, it } from "vitest";
import { speakingNow } from "./speaker";

describe("speakingNow", () => {
  it("names the speaker of the newest line while it is recent", () => {
    expect(speakingNow([{ start_ms: 1000, speaker: "Me" }, { start_ms: 12000, speaker: "Them" }], 15000)).toBe("Them");
  });
  it("is null when the last line is old, unlabelled or there are none", () => {
    expect(speakingNow([{ start_ms: 1000, speaker: "Me" }], 60000)).toBeNull();
    expect(speakingNow([{ start_ms: 1000, speaker: "" }], 2000)).toBeNull();
    expect(speakingNow([], 2000)).toBeNull();
  });
});
