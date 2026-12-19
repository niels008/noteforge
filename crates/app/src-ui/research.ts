// Research proof for a product owner: who asked for an idea, how many different customers, how recently and whether it is rising.
// Customer and segment live in a note's tags (`customer/Acme`, `segment/Enterprise`), so they are plain, visible and editable anywhere.
// Pure functions only: everything here is computed from what the notes say, nothing is guessed.

import type { PoIdea } from "./bindings/PoIdea";
import { maskPersonal } from "./mask";

export const CUSTOMER = "customer/";
export const SEGMENT = "segment/";
const DAY = 86_400_000;

/** The value of the first tag with this prefix ("customer/Acme" -> "Acme"), or "". */
export function tagValue(tagNames: readonly string[], prefix: string): string {
  const t = tagNames.find((n) => n.startsWith(prefix));
  return t ? t.slice(prefix.length).trim() : "";
}

/** A customer or segment name as a tag value: one line, no `#` or commas, at most 60 characters. */
export const cleanValue = (v: string): string => v.replace(/[#,\n\r]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);

/** The tag names with this prefix's tag replaced by `prefix + value` (or removed when the value is empty). Other tags are kept. */
export function retag(tagNames: readonly string[], prefix: string, value: string): string[] {
  const v = cleanValue(value);
  return [...tagNames.filter((n) => !n.startsWith(prefix)), ...(v ? [prefix + v] : [])];
}

export interface Strength {
  /** Different calls or notes it came up in. */
  calls: number;
  /** Different customers among the sources that have a customer tag. */
  customers: number;
  /** Sources without a customer tag. */
  untagged: number;
  segments: string[];
  /** Newest source date in ms, 0 when unknown. */
  lastMs: number;
  trend: "rising" | "steady" | "fading" | "unknown";
  level: "strong" | "some" | "thin";
}

export function strength(idea: PoIdea, now: number): Strength {
  const byId = new Map(idea.sources.map((s) => [s.id, s]));
  const sources = [...byId.values()];
  const named = new Set(sources.map((s) => s.customer.trim().toLowerCase()).filter(Boolean));
  const untagged = sources.filter((s) => !s.customer.trim()).length;
  const segments = [...new Set(sources.map((s) => s.segment.trim()).filter(Boolean))].sort();
  const dated = sources.map((s) => s.date_ms).filter((d) => d > 0);
  const recent = dated.filter((d) => now - d <= 30 * DAY).length;
  const prior = dated.filter((d) => now - d > 30 * DAY && now - d <= 60 * DAY).length;
  const trend = recent + prior < 2 ? "unknown" : recent > prior ? "rising" : recent < prior ? "fading" : "steady";
  const voices = named.size + untagged; // a call without a customer counts as one voice of its own
  return { calls: sources.length, customers: named.size, untagged, segments, lastMs: dated.length ? Math.max(...dated) : 0, trend, level: voices >= 3 ? "strong" : voices === 2 ? "some" : "thin" };
}

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

/** "3 customers + 1 untagged call · Enterprise, SMB · last 4 days ago · rising", as one line. */
export function strengthText(s: Strength, now: number): string {
  const who = s.customers > 0 ? plural(s.customers, "customer") + (s.untagged ? ` + ${plural(s.untagged, "call")} without a customer` : "") : plural(s.calls, "call");
  const parts = [who];
  if (s.segments.length) parts.push(s.segments.join(", "));
  if (s.lastMs) { const d = Math.max(0, Math.floor((now - s.lastMs) / DAY)); parts.push(d === 0 ? "last today" : `last ${plural(d, "day")} ago`); }
  if (s.trend !== "unknown") parts.push(s.trend);
  return parts.join(" · ");
}

const day = (ms: number) => (ms > 0 ? new Date(ms).toISOString().slice(0, 10) : "");

/** The idea with its proof as Markdown: for a note, a Confluence page, a Jira story or an e-mail. */
export function evidencePack(i: PoIdea, now: number, mask = false): string {
  const s = strength(i, now);
  const lines = [`# Evidence: ${i.title}`, "", i.why && `**Why it matters:** ${i.why}`, `**Strength:** ${strengthText(s, now)}`, i.similar_key ? `**Possibly the same as ${i.similar_key}:** ${i.similar_title ?? ""}` : "", "", "## What people said", ""];
  const ev = i.evidence.length ? i.evidence : i.quote ? [{ source: i.sources[0]!, quote: i.quote, quote_found: i.quote_found }] : [];
  for (const e of ev) {
    const who = [e.source.customer, e.source.segment && `(${e.source.segment})`].filter(Boolean).join(" ");
    lines.push(`- “${e.quote}”${e.quote_found ? "" : " *(not found word for word in the note: check it)*"}`, `  - ${[who, e.source.title, day(e.source.date_ms)].filter(Boolean).join(" · ")}`);
  }
  if (!ev.length) lines.push("- (no quote was kept for this idea)");
  lines.push("", "_Quotes come from call recordings and notes kept in Noteforge._");
  const text = lines.filter((l, k) => l !== "" || lines[k - 1] !== "").join("\n");
  return mask ? maskPersonal(text) : text;
}

export interface OverviewRow { idea: PoIdea; asked: boolean[]; /** Calls with no customer tag, or from customers not shown as a column. */ others: number; strength: Strength }
export interface Overview { customers: string[]; hiddenCustomers: number; rows: OverviewRow[] }

/** Who asked for what: one row per idea, one column per customer (the ones that raised the most ideas first). */
export function overview(ideas: readonly PoIdea[], now: number, maxColumns = 6): Overview {
  const perCustomer = new Map<string, { name: string; ideas: number }>();
  for (const i of ideas) {
    for (const key of new Set(i.sources.map((s) => s.customer.trim().toLowerCase()).filter(Boolean))) {
      const name = i.sources.find((s) => s.customer.trim().toLowerCase() === key)!.customer.trim();
      const e = perCustomer.get(key) ?? { name, ideas: 0 };
      e.ideas += 1; perCustomer.set(key, e);
    }
  }
  const ranked = [...perCustomer.entries()].sort((a, b) => b[1].ideas - a[1].ideas || a[1].name.localeCompare(b[1].name));
  const shown = ranked.slice(0, maxColumns);
  const keys = shown.map(([k]) => k);
  const rows = ideas.map((idea) => {
    const named = new Set(idea.sources.map((s) => s.customer.trim().toLowerCase()).filter(Boolean));
    const asked = keys.map((k) => named.has(k));
    const others = idea.sources.filter((s) => { const k = s.customer.trim().toLowerCase(); return !k || !keys.includes(k); }).length;
    return { idea, asked, others, strength: strength(idea, now) };
  });
  return { customers: shown.map(([, v]) => v.name), hiddenCustomers: ranked.length - shown.length, rows };
}
