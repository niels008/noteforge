import { describe, expect, it } from "vitest";
import { continueList, indentLines, toggleLinePrefix, toggleWrap, wordCount } from "./editing";

describe("continueList", () => {
  it("starts the next bullet", () => {
    const r = continueList("- one", 5);
    expect(r?.value).toBe("- one\n- ");
    expect(r?.start).toBe(8);
  });
  it("numbers the next item and keeps indentation", () => {
    expect(continueList("  3. c", 6)?.value).toBe("  3. c\n  4. ");
  });
  it("starts an unchecked task after a checked one", () => {
    expect(continueList("- [x] done", 10)?.value).toBe("- [x] done\n- [ ] ");
  });
  it("ends the list on an empty item", () => {
    const r = continueList("a\n- one\n- ", 10);
    expect(r?.value).toBe("a\n- one\n");
  });
  it("ignores plain text and the caret inside the marker", () => {
    expect(continueList("hello", 5)).toBeNull();
    expect(continueList("- one", 1)).toBeNull();
  });
});

describe("toggleWrap", () => {
  it("wraps and unwraps a selection", () => {
    const w = toggleWrap("a bold b", 2, 6, "**");
    expect(w.value).toBe("a **bold** b");
    expect(toggleWrap(w.value, w.start, w.end, "**").value).toBe("a bold b");
  });
  it("puts the caret between marks when nothing is selected", () => {
    const w = toggleWrap("ab", 1, 1, "*");
    expect([w.value, w.start]).toEqual(["a**b", 2]);
  });
});

describe("indentLines", () => {
  it("indents every selected line and outdents again", () => {
    const i = indentLines("a\nb\nc", 0, 3, false);
    expect(i.value).toBe("  a\n  b\nc");
    expect(indentLines(i.value, i.start, i.end, true).value).toBe("a\nb\nc");
  });
  it("does nothing to unindented text when outdenting", () => {
    expect(indentLines("a", 0, 1, true).value).toBe("a");
  });
});

it("counts words", () => {
  expect(wordCount("  one two\nthree ")).toBe(3);
  expect(wordCount("")).toBe(0);
});

describe("toggleLinePrefix", () => {
  it("makes the touched lines bullets and back", () => {
    const a = toggleLinePrefix("one\ntwo\nthree", 0, 7, "- ");
    expect(a.value).toBe("- one\n- two\nthree");
    expect(toggleLinePrefix(a.value, a.start, a.end, "- ").value).toBe("one\ntwo\nthree");
  });
  it("replaces another marker and keeps indentation", () => {
    expect(toggleLinePrefix("  1. item", 4, 4, "- [ ] ").value).toBe("  - [ ] item");
    expect(toggleLinePrefix("# Title", 0, 0, "## ").value).toBe("## Title");
  });
});
