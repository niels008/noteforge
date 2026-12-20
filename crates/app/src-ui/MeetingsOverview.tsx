// All meetings with their transcripts: search, filter by customer or product, grouped by month.
import { useEffect, useMemo, useState } from "react";
import type { MeetingRow } from "./bindings/MeetingRow";
import { call } from "./ui";
import { go, openItem } from "./nav";
import { S } from "./store";
import { openAskAbout } from "./AskAbout";
import { openTaskPicker } from "./TasksFromNote";
import { CustomerPicker } from "./CustomersSettings";
import { dayOf, filterMeetings, groupByMonth, monthName } from "./meetingsview";
import { Button, RowButton } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { Select } from "./components/ui/select";

const customerName = (m: MeetingRow) =>
  m.tags.map((t) => S.tagById.get(t)?.name ?? "").find((n) => n.startsWith("customer/"))?.slice("customer/".length).replace(/-/g, " ") ?? "";

const dayLabel = (m: MeetingRow) => {
  const d = new Date(`${dayOf(m)}T12:00:00`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  const t = /\d{2}:\d{2}$/.exec(m.recorded)?.[0];
  return t ? `${d} ${t}` : d;
};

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
    <Card className="flex flex-col gap-2 p-4">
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
      <div className="text-sm text-muted-foreground">Fixed a name or deleted a line in the transcript? Open the note, edit it, then write the summary again from what it says now.</div>
      {shown.length === 0 && <div className="py-2 text-sm text-muted-foreground">No meetings match.</div>}
      {groupByMonth(shown).map((g) => (
        <section key={g.month} className="flex flex-col gap-1" aria-label={monthName(g.month)}>
          <h3 className="m-0 mt-2 text-sm font-semibold text-muted-foreground">{monthName(g.month)}</h3>
          {g.rows.map((m) => (
            <div key={m.id} className="flex flex-col gap-1 border-t border-border py-2 first:border-t-0">
              <div className="flex items-baseline gap-3">
                <span className="w-[8.5rem] shrink-0 whitespace-nowrap text-sm tabular-nums text-muted-foreground">{dayLabel(m)}</span>
                <RowButton className="min-w-0 grow" onClick={() => { go({ page: "notes" }); openItem("note", m.id); }}>{m.title}</RowButton>
              </div>
              <div className="flex flex-wrap items-center gap-2 sm:pl-[9.25rem]">
                <span className="whitespace-nowrap text-xs text-muted-foreground" title={m.transcript_lines ? "The transcript is in the note" : "This note has no transcript"}>
                  {m.transcript_lines ? <><Icon name="file-text" className="mr-1 inline size-3" />Transcript, {m.transcript_lines} lines{m.minutes ? `, ${m.minutes} min` : ""}{!m.has_summary && ", no summary"}</> : "No transcript"}
                </span>
                <CustomerPicker id={m.id} tags={m.tags} />
                <Button size="sm" onClick={() => openAskAbout(m.id, m.title)} title="Ask AI questions about this conversation"><Icon name="sparkles" className="size-3.5" />Ask AI</Button>
                <Button size="sm" onClick={() => openTaskPicker(m.id, m.title)} title="Make tasks from the action items and the transcript">Make tasks</Button>
                {m.transcript_lines > 0 && <Button size="sm" disabled={busy || !canSummarize} title={canSummarize ? "Write the summary again from the transcript in the note" : "Download a summary model first"} onClick={() => onRegenerate(m.id)}>Summary again</Button>}
              </div>
            </div>
          ))}
        </section>
      ))}
    </Card>
  );
}
