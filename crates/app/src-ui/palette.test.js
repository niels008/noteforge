import { describe, expect, it } from "vitest";
import { fuzzy, rank } from "./palette.js";

describe("fuzzy", () => {
  it("matches subsequences case-insensitively and rejects the rest", () => {
    expect(fuzzy("nwn", "New note")).toBeGreaterThan(0);
    expect(fuzzy("xyz", "New note")).toBe(-1);
    expect(fuzzy("", "anything")).toBe(0);
  });
  it("prefers contiguous and word-start matches", () => {
    expect(fuzzy("note", "New note")).toBeGreaterThan(fuzzy("note", "n-o-t-e things"));
  });
});

describe("rank", () => {
  const entries = [{ label: "Go to Trash" }, { label: "New note" }, { label: "Toggle theme" }];
  it("orders by score and drops non-matches", () => {
    expect(rank(entries, "tra").map((e) => e.label)).toEqual(["Go to Trash"]);
    expect(rank(entries, "t").length).toBe(3);
  });
  it("returns everything in original order for an empty query", () => {
    expect(rank(entries, "").map((e) => e.label)).toEqual(["Go to Trash", "New note", "Toggle theme"]);
  });
  it("respects the limit", () => {
    expect(rank(entries, "", 2).length).toBe(2);
  });
});
