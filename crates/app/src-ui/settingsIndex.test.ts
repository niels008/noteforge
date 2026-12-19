import { describe, expect, it } from "vitest";
import { searchSettings, visibleSections, SETTINGS, SECTION_TITLES } from "./settingsIndex";
import { snippet } from "./palette";

describe("settings search", () => {
  it("finds a setting by the words people use, and says which section it is in", () => {
    expect(searchSettings("zoom")[0]).toMatchObject({ section: "appearance", label: "Interface size" });
    expect(searchSettings("anthropic key").some((r) => r.section === "claude")).toBe(true);
    expect(searchSettings("lock")[0]?.label).toBe("Lock Noteforge");
  });
  it("needs every word, and finds nothing for nonsense", () => {
    expect(searchSettings("zoom jira")).toEqual([]);
    expect(searchSettings("qqqzzz")).toEqual([]);
    expect(searchSettings("  ")).toEqual([]);
  });
  it("shows every section without a query and only the matching ones with one", () => {
    expect(visibleSections("")).toBeNull();
    expect([...(visibleSections("jql") ?? [])]).toEqual(["jira"]);
    expect([...(visibleSections("jira") ?? [])].sort()).toEqual(["claude", "jira", "products"]);
  });
  it("gives every result a description to read under its title", () => { for (const r of searchSettings("e")) expect(r.desc.length).toBeGreaterThan(3); });
  it("only points at sections that exist", () => { for (const s of SETTINGS) expect(SECTION_TITLES[s.section]).toBeDefined(); });
});

describe("snippet", () => {
  it("shows the words around the match", () => {
    const text = "x".repeat(80) + " the launch date is Friday " + "y".repeat(80);
    const s = snippet(text, "launch date");
    expect(s).toContain("launch date");
    expect(s.startsWith("…")).toBe(true);
  });
  it("starts at the beginning when there is no match", () => { expect(snippet("hello   world", "zzz")).toBe("hello world"); });
});
