// Pure helpers for the customer list.

import type { CustomerRow } from "./bindings/CustomerRow";

const DAY = 86_400_000;

/** "Last contact 12 Dec 2026 · 3 notes", or "Not contacted yet". */
export function contactText(r: Pick<CustomerRow, "last_contact_ms" | "notes">): string {
  if (!r.last_contact_ms) return "Not contacted yet";
  const d = new Date(r.last_contact_ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  return `Last contact ${d}${r.notes ? ` · ${r.notes} note${r.notes === 1 ? "" : "s"}` : ""}`;
}

export type ContactFilter = "all" | "never" | "stale";
/** Never contacted, or not within the last 30 days. */
export function filterRows(rows: CustomerRow[], f: ContactFilter, now: number): CustomerRow[] {
  return f === "never" ? rows.filter((r) => !r.last_contact_ms) : f === "stale" ? rows.filter((r) => !r.last_contact_ms || now - r.last_contact_ms > 30 * DAY) : rows;
}


export const FIELD_LABELS: Record<string, string> = { company: "Company", name: "Person (full name)", first_name: "First name", last_name: "Last name", role: "Role", email: "Email", domain: "Website or email domain", segment: "Segment", aliases: "Other names", contacted: "Last contact date", ignore: "Do not import" };

/** The file's bytes as base64, in pieces so a large file does not overflow the call stack. */
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

const n = (k: number, w: string, many = `${w}s`) => `${k} ${k === 1 ? w : many}`;
/** "12 companies (3 already on the list), 18 people and 2 individual customers from 30 rows". */
export function summaryText(p: { rows: number; companies_new: number; companies_updated: number; contacts: number; individuals: number }): string {
  const companies = p.companies_new + p.companies_updated;
  const parts = [n(companies, "company", "companies") + (p.companies_updated ? ` (${p.companies_updated} already on the list)` : ""), n(p.contacts, "person", "people"), n(p.individuals, "individual customer")];
  return `${parts.slice(0, 2).join(", ")} and ${parts[2]} from ${n(p.rows, "row")}`;
}
