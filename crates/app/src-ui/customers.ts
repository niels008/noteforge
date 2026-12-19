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

