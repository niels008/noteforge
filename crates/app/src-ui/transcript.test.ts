import { describe, expect, it } from "vitest";
import { hasTranscript, minuteLabel, parseTranscript, turns } from "./transcript";

const body = "## Summary\nx\n\n## Transcript\n\n**00:05** Me: hello\n\n**00:09** Me: again\n\n**01:02** Them: hi there\n\n**01:30** no speaker\n";

describe("transcript", () => {
  it("detects and parses lines", () => {
    expect(hasTranscript(body)).toBe(true);
    expect(hasTranscript("## Summary")).toBe(false);
    const l = parseTranscript(body);
    expect(l).toHaveLength(4);
    expect(l[2]).toEqual({ at: 62, who: "them", text: "hi there" });
    expect(l[3].who).toBeNull();
  });
  it("groups consecutive speakers", () => {
    const t = turns(parseTranscript(body));
    expect(t.map((x) => x.lines.length)).toEqual([2, 1, 1]);
    expect(t[0].start).toBe(5);
  });
  it("formats times", () => expect(minuteLabel(62)).toBe("1:02"));
});
