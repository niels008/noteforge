import { describe, expect, it } from "vitest";
import type { PoIdea } from "./bindings/PoIdea";
import { cleanValue, evidencePack, retag, strength, strengthText, tagValue } from "./research";

const NOW = Date.UTC(2026, 11, 19);
const D = 86_400_000;
const src = (id: string, customer: string, ageDays: number, segment = "") => ({ id, title: `Call ${id}`, customer, segment, date_ms: NOW - ageDays * D });
const idea = (sources: ReturnType<typeof src>[], extra: Partial<PoIdea> = {}): PoIdea => ({
  title: "Excel export", why: "Admins copy by hand", quote: "we need Excel export", quote_found: true, sources, similar_key: null, similar_title: null, is_new: false, status: "", runs: 1,
  evidence: sources.map((s) => ({ source: s, quote: `quote from ${s.id}`, quote_found: true })), ...extra,
});

describe("customer and segment tags", () => {
  it("reads and replaces the prefixed tag and keeps the other tags", () => {
    expect(tagValue(["work", "customer/Acme", "segment/SMB"], "customer/")).toBe("Acme");
    expect(tagValue(["work"], "customer/")).toBe("");
    expect(retag(["work", "customer/Acme"], "customer/", "Bram BV")).toEqual(["work", "customer/Bram BV"]);
    expect(retag(["work", "customer/Acme"], "customer/", "  ")).toEqual(["work"]);
  });
  it("cleans a typed value", () => { expect(cleanValue(" #Acme,\n  Corp ")).toBe("Acme Corp"); expect(cleanValue("x".repeat(100)).length).toBe(60); });
});

describe("strength of the evidence", () => {
  it("counts different customers, not different calls with the same customer", () => {
    const s = strength(idea([src("a", "Acme", 3, "Enterprise"), src("b", "acme", 10, "Enterprise"), src("c", "Bram", 5, "SMB")]), NOW);
    expect(s).toMatchObject({ calls: 3, customers: 2, untagged: 0, segments: ["Enterprise", "SMB"], level: "some" });
  });
  it("is strong from three different voices and thin for one", () => {
    expect(strength(idea([src("a", "A", 1), src("b", "B", 1), src("c", "", 1)]), NOW).level).toBe("strong");
    expect(strength(idea([src("a", "A", 1)]), NOW).level).toBe("thin");
  });
  it("sees a rising trend only with enough dated calls", () => {
    expect(strength(idea([src("a", "A", 2), src("b", "B", 9), src("c", "C", 45)]), NOW).trend).toBe("rising");
    expect(strength(idea([src("a", "A", 40), src("b", "B", 45), src("c", "C", 3)]), NOW).trend).toBe("fading");
    expect(strength(idea([src("a", "A", 2)]), NOW).trend).toBe("unknown");
  });
  it("says it in one line", () => {
    const s = strength(idea([src("a", "Acme", 4, "Enterprise"), src("b", "Bram", 9, "SMB"), src("c", "", 12)]), NOW);
    expect(strengthText(s, NOW)).toBe("2 customers + 1 call without a customer · Enterprise, SMB · last 4 days ago · rising");
  });
});

describe("evidence pack", () => {
  it("lists every quote with who said it and where, and masks personal details on request", () => {
    const i = idea([src("a", "Acme", 4, "Enterprise")], { evidence: [{ source: src("a", "Acme", 4, "Enterprise"), quote: "mail anna@example.com", quote_found: false }] });
    const plain = evidencePack(i, NOW);
    expect(plain).toContain("# Evidence: Excel export");
    expect(plain).toContain("Acme (Enterprise) · Call a · 2026-12-15");
    expect(plain).toContain("not found word for word");
    expect(evidencePack(i, NOW, true)).not.toContain("anna@example.com");
  });
});

describe("overview", () => {
  const src = (id: string, customer: string) => ({ id, title: id, customer, segment: "", date_ms: 0 });
  const idea = (title: string, sources: ReturnType<typeof src>[]) => ({ title, why: "", quote: "", quote_found: false, sources, evidence: [], similar_key: null, similar_title: null, is_new: false, runs: 1, status: "" }) as unknown as import("./bindings/PoIdea").PoIdea;
  it("makes a column per customer, busiest first, and marks who asked", async () => {
    const { overview } = await import("./research");
    const o = overview([idea("A", [src("1", "Harbor"), src("2", "Delta")]), idea("B", [src("3", "harbor")]), idea("C", [src("4", "")])], 0);
    expect(o.customers).toEqual(["Harbor", "Delta"]);
    expect(o.rows.map((r) => r.asked)).toEqual([[true, true], [true, false], [false, false]]);
    expect(o.rows[2]!.others).toBe(1); // a call without a customer is not lost
  });
  it("keeps the number of columns small and says how many customers are left out", async () => {
    const { overview } = await import("./research");
    const many = idea("A", ["a", "b", "c", "d"].map((c, k) => src(String(k), c)));
    const o = overview([many], 0, 2);
    expect(o.customers).toHaveLength(2);
    expect(o.hiddenCustomers).toBe(2);
    expect(o.rows[0]!.others).toBe(2);
  });
});
