import { describe, expect, it } from "vitest";
import { FONTS, cleanFontName, fontStack } from "./font";

describe("font", () => {
  it("keeps only safe characters of a typed font name", () => {
    expect(cleanFontName('  Fira  Code";}body{x:y ')).toBe("Fira Codebodyxy");
    expect(cleanFontName("Source Sans 3")).toBe("Source Sans 3");
  });
  it("puts a custom font first and falls back to the system font", () => {
    expect(fontStack("custom", "Fira Code")).toMatch(/^"Fira Code", system-ui/);
    expect(fontStack("custom", "")).toMatch(/^system-ui/);
  });
  it("every preset ends in a generic family so text never has no font", () => {
    for (const f of FONTS) expect(f.stack).toMatch(/(sans-serif|serif|monospace)$/);
  });
});
