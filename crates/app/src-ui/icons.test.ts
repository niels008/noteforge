import { describe, expect, it } from "vitest";
import { GLYPHS } from "./icons";
import { readFileSync } from "node:fs";

describe("icons", () => {
  const src = readFileSync(new URL("./icons.ts", import.meta.url), "utf8");
  it("only contains plain drawing shapes: no scripts, handlers or links", () => {
    const shapes = src.slice(src.indexOf("= {", src.indexOf("const SHAPES")), src.indexOf("};", src.indexOf("const SHAPES")));
    expect(shapes).not.toMatch(/script|on\w+=|href|<style|<image|<use|<foreignObject/i);
    for (const m of shapes.matchAll(/<(\w+)/g)) expect(["path", "circle", "rect", "line", "polyline", "polygon", "ellipse"]).toContain(m[1]);
  });
  it("maps every glyph to an icon that exists", () => {
    for (const name of Object.values(GLYPHS)) expect(src).toContain(`"${name}":`);
  });
});
