import { describe, expect, it } from "vitest";
import type { CustomerRow } from "./bindings/CustomerRow";
import { contactText, filterRows, summaryText, toBase64 } from "./customers";

const NOW = Date.UTC(2026, 11, 19);
const D = 86_400_000;
const row = (name: string, ageDays: number | null, notes = 0): CustomerRow => ({ customer: { kind: "company", name, segment: "", domains: [], emails: [], contacts: [], aliases: [], contacted_ms: 0 }, last_contact_ms: ageDays === null ? 0 : NOW - ageDays * D, notes });

describe("customer contact tracking", () => {
  it("says when you last spoke, or that you have not", () => {
    expect(contactText(row("A", null))).toBe("Not contacted yet");
    expect(contactText(row("A", 3, 2))).toMatch(/^Last contact .* · 2 notes$/);
    expect(contactText(row("A", 3, 1))).toMatch(/1 note$/);
  });
  it("finds customers never contacted or not contacted for 30 days", () => {
    const rows = [row("Fresh", 3), row("Old", 52), row("Never", null)];
    expect(filterRows(rows, "all", NOW)).toHaveLength(3);
    expect(filterRows(rows, "never", NOW).map((r) => r.customer.name)).toEqual(["Never"]);
    expect(filterRows(rows, "stale", NOW).map((r) => r.customer.name)).toEqual(["Old", "Never"]);
  });
});

describe("import summary", () => {
  it("counts companies, people and individuals", () => {
    expect(summaryText({ rows: 30, companies_new: 9, companies_updated: 3, contacts: 18, individuals: 1 })).toBe("12 companies (3 already on the list), 18 people and 1 individual customer from 30 rows");
  });
  it("encodes bytes as base64", () => {
    expect(toBase64(new TextEncoder().encode("a;b"))).toBe("YTti");
    expect(toBase64(new Uint8Array(100_000)).length).toBe(Math.ceil(100_000 / 3) * 4);
  });
});
