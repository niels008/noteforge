import { describe, expect, it } from "vitest";
import { degrees, layout } from "./graphlayout";

const ids = (...a: string[]) => a.map((id) => ({ id, title: id }));

describe("layout", () => {
  it("is deterministic and keeps every node inside the box", () => {
    const nodes = ids("a", "b", "c", "d", "e");
    const edges: [string, string][] = [["a", "b"], ["b", "c"], ["c", "a"]];
    const one = layout(nodes, edges, 800, 500);
    expect(layout(nodes, edges, 800, 500)).toEqual(one);
    for (const p of one) {
      expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      expect(p.x).toBeGreaterThanOrEqual(0); expect(p.x).toBeLessThanOrEqual(800);
      expect(p.y).toBeGreaterThanOrEqual(0); expect(p.y).toBeLessThanOrEqual(500);
    }
  });
  it("puts linked notes closer together than unlinked ones", () => {
    const nodes = ids("a", "b", "c", "d");
    const p = Object.fromEntries(layout(nodes, [["a", "b"], ["c", "d"]], 800, 500).map((n) => [n.id, n]));
    const dist = (x: string, y: string): number => Math.hypot(p[x].x - p[y].x, p[x].y - p[y].y);
    expect(dist("a", "b")).toBeLessThan(dist("a", "c"));
    expect(dist("c", "d")).toBeLessThan(dist("b", "d"));
  });
  it("handles empty, single, duplicate and dangling input", () => {
    expect(layout([], [], 100, 100)).toEqual([]);
    expect(layout(ids("a"), [], 100, 100)).toHaveLength(1);
    const out = layout(ids("a", "b"), [["a", "b"], ["a", "b"], ["a", "zzz"], ["a", "a"]], 100, 100);
    expect(out.every((p) => Number.isFinite(p.x))).toBe(true);
  });
  it("counts links per note", () => {
    expect([...degrees(ids("a", "b", "c"), [["a", "b"], ["a", "c"]])]).toEqual([["a", 2], ["b", 1], ["c", 1]]);
  });
});
