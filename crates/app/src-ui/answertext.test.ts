import { describe, expect, it } from "vitest";
import { parseBlocks, parseInline } from "./answertext";

describe("answer text", () => {
  it("turns bold, code, italics and citations into pieces", () => {
    expect(parseInline("Use **Edit / Split** with `.md` files [1].")).toEqual([
      { t: "text", v: "Use " }, { t: "b", v: "Edit / Split" }, { t: "text", v: " with " }, { t: "code", v: ".md" }, { t: "text", v: " files " }, { t: "cite", n: 1 }, { t: "text", v: "." },
    ]);
    expect(parseInline("an *important* point")[1]).toEqual({ t: "i", v: "important" });
  });
  it("leaves unfinished markers alone while an answer is still arriving", () => {
    expect(parseInline("half **bold")).toEqual([{ t: "text", v: "half **bold" }]);
  });
  it("groups lines into paragraphs and lists, even without blank lines around a list", () => {
    const b = parseBlocks("Here is what they say:\n- one [1]\n- two\n\nNext paragraph.\n1. first\n2. second");
    expect(b.map((x) => x.t)).toEqual(["p", "ul", "p", "ol"]);
    expect(b[1]).toMatchObject({ t: "ul", items: [[{ t: "text", v: "one " }, { t: "cite", n: 1 }], [{ t: "text", v: "two" }]] });
  });
  it("reads headings and fenced code, including a fence that is not closed yet", () => {
    expect(parseBlocks("## Steps\n```sql\nSELECT 1;\n```")).toEqual([{ t: "h", inline: [{ t: "text", v: "Steps" }] }, { t: "code", v: "SELECT 1;" }]);
    expect(parseBlocks("```\nabc")).toEqual([{ t: "code", v: "abc" }]);
  });
  it("never produces markup: angle brackets stay text", () => {
    expect(parseInline("<script>x</script>")).toEqual([{ t: "text", v: "<script>x</script>" }]);
  });
});
