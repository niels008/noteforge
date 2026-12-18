import { expect, it } from "vitest";
import { sampleBody } from "./samples";
import { hasTranscript, parseTranscript } from "./transcript";

it("sample meetings read back as a transcript with both speakers", () => {
  const body = sampleBody({ title: "t", summary: "s", lines: ["Me: hi", "Them: hello", "Them: more"] });
  expect(hasTranscript(body)).toBe(true);
  const l = parseTranscript(body);
  expect(l.map((x) => x.who)).toEqual(["me", "them", "them"]);
  expect(l[1].at).toBe(40);
});
