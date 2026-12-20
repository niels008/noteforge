// All meetings with their transcripts: a list by day (date heading, a tile, title and who, the time at the right),
// with search and customer/product filters. Actions sit behind the "…" menu so the list stays calm.
import { useEffect, useMemo, useState } from "react";
import type { MeetingRow } from "./bindings/MeetingRow";
import { call, toast } from "./ui";
import { go, openItem } from "./nav";
import { S, reload } from "./store";
import { openAskAbout } from "./AskAbout";
import { openTaskPicker } from "./TasksFromNote";
import { CustomerPicker } from "./CustomersSettings";
import { dayHeading, filterMeetings, groupByDay, initials, timeOf } from "./meetingsview";
import { Button } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { Select } from "./components/ui/select";

const customerName = (m: MeetingRow) =>
  m.tags.map((t) => S.tagById.get(t)?.name ?? "").find((n) => n.startsWith("customer/"))?.slice("customer/".length).replace(/-/g, " ").replace(/\b\p{L}/gu, (c) => c.toUpperCase()) ?? "";

const DISMISSED = "nf-customer-suggestion-dismissed";
const dismissed = (): string[] => { try { return JSON.parse(localStorage.getItem(DISMISSED) ?? "[]") as string[]; } catch { return []; } };

/** "Add to <customer>  ✓ ✕": the customer a call looks like, one click to tag it or to dismiss the suggestion. */
function CustomerSuggestion({ id }: { id: string }) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (dismissed().includes(id)) return;
    void call("customers_suggest", { id }).then((l) => setName(l[0] ?? null)).catch(() => {});
  }, [id]);
  if (!name) return null;
  const done = () => setName(null);
  return (
    <span className="mtg-suggest" role="group" aria-label={`Add to customer ${name}`}>
      <span className="text-muted-foreground">Add to</span>
      <Icon name="user" className="size-3.5" /><span className="max-w-40 truncate">{name}</span>
      <button type="button" aria-label={`Tag with customer ${name}`} title="Tag this meeting with this customer" className="ok"
        onClick={() => void call("customers_tag_note", { id, name }).then(async () => { done(); await reload(); toast(`Tagged with customer ${name}`); }).catch((e) => toast(String(e), true))}><Icon name="check" className="size-3.5" /></button>
      <button type="button" aria-label="Dismiss this suggestion" title="Not this customer"
        onClick={() => { localStorage.setItem(DISMISSED, JSON.stringify([...dismissed(), id])); done(); }}><Icon name="x" className="size-3.5" /></button>
    </span>
  );
}

function Row({ m, canSummarize, busy, onRegenerate }: { m: MeetingRow; canSummarize: boolean; busy: boolean; onRegenerate: (id: string) => void }) {
  const customer = customerName(m);
  const facts = m.transcript_lines
    ? [m.minutes ? `${m.minutes} min` : "", `${m.transcript_lines} lines`, m.has_summary ? "" : "no summary"].filter(Boolean).join(" · ")
    : "No transcript";
  const who = [customer || m.calendar_event, facts].filter(Boolean).join(" · ");
  const open = () => { go({ page: "notes" }); openItem("note", m.id); };
  return (
    <div className="mtg-row">
      <span className={"mtg-tile" + (customer ? " has-customer" : "")} aria-hidden="true">{customer ? initials(customer) : <Icon name="file-text" className="size-[18px]" />}</span>
      <button type="button" className="mtg-main" onClick={open}>
        <span className="mtg-title">{m.title}</span>
        <span className="mtg-sub">{who}</span>
      </button>
      {!customer && <CustomerSuggestion id={m.id} />}
      <span className="mtg-picker"><CustomerPicker id={m.id} tags={m.tags} /></span>
      <span className="mtg-time">{timeOf(m)}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild><Button size="icon" variant="ghost" aria-label={`Actions for ${m.title}`} className="mtg-more"><Icon name="ellipsis" className="size-4" /></Button></DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={open}>Open the note and transcript</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openAskAbout(m.id, m.title)}>Ask AI about this meeting</DropdownMenuItem>
          <DropdownMenuItem onSelect={() => openTaskPicker(m.id, m.title)}>Make tasks</DropdownMenuItem>
          {m.transcript_lines > 0 && <DropdownMenuItem disabled={busy || !canSummarize} onSelect={() => onRegenerate(m.id)}>{canSummarize ? "Write the summary again" : "Write the summary again (download a summary model first)"}</DropdownMenuItem>}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

export function MeetingsOverview({ canSummarize, busy, onRegenerate, refreshKey }: { canSummarize: boolean; busy: boolean; onRegenerate: (id: string) => void; refreshKey: number }) {
  const [rows, setRows] = useState<MeetingRow[] | null>(null);
  const [query, setQuery] = useState("");
  const [customer, setCustomer] = useState("");
  const [tag, setTag] = useState("");
  useEffect(() => { call("meetings_overview").then(setRows).catch(() => setRows([])); }, [refreshKey]);

  const customers = useMemo(() => [...new Set((rows ?? []).map(customerName).filter(Boolean))].sort(), [rows]);
  const products = S.products.products.filter((p) => p.tag && (rows ?? []).some((m) => m.tags.includes(p.tag!)));
  const shown = useMemo(() => filterMeetings(rows ?? [], { query, customer, tag }, customerName), [rows, query, customer, tag]);
  if (!rows || rows.length === 0) return null;
  const filtering = !!(query || customer || tag);

  return (
    <Card className="flex flex-col gap-1 p-4">
      <div className="flex flex-wrap items-center gap-2">
        <b className="grow">All meetings <span className="font-normal text-muted-foreground">({filtering ? `${shown.length} of ${rows.length}` : rows.length})</span></b>
        <Input aria-label="Search meetings" className="w-48" placeholder="Search meetings" value={query} onChange={(e) => setQuery(e.target.value)} />
        {customers.length > 0 && (
          <Select aria-label="Customer" className="w-44" value={customer} onChange={(e) => setCustomer(e.target.value)}>
            <option value="">All customers</option>{customers.map((c) => <option key={c} value={c}>{c}</option>)}
          </Select>
        )}
        {products.length > 0 && (
          <Select aria-label="Product" className="w-40" value={tag} onChange={(e) => setTag(e.target.value)}>
            <option value="">All products</option>{products.map((p) => <option key={p.id} value={p.tag!}>{p.name}</option>)}
          </Select>
        )}
      </div>
      <div className="text-sm text-muted-foreground">Fixed a name or deleted a line in the transcript? Open the note, edit it, then write the summary again from the "…" menu.</div>
      {shown.length === 0 && <div className="py-2 text-sm text-muted-foreground">No meetings match.</div>}
      {groupByDay(shown).map((g) => (
        <section key={g.day} aria-label={dayHeading(g.day)} className="flex flex-col">
          <h3 className="mtg-day">{dayHeading(g.day)}</h3>
          {g.rows.map((m) => <Row key={m.id} m={m} canSummarize={canSummarize} busy={busy} onRegenerate={onRegenerate} />)}
        </section>
      ))}
    </Card>
  );
}
