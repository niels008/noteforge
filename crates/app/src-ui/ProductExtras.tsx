// Three helpers on the Product page: how much each customer counts, telling customers when what they asked for is done,
// and adding one email by hand. All of it stays on this computer.

import { useEffect, useRef, useState } from "react";
import type { PoIdea } from "./bindings/PoIdea";
import { Button } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "./components/ui/dialog";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { Select } from "./components/ui/select";
import { Field } from "./components/ui/field";
import { NO_WEIGHTS, WEIGHT_LABELS, closeLoop, norm, thanksMessage, type Weights } from "./research";
import { productFiling, reload } from "./store";
import { call, toast } from "./ui";

/** The customers and segments that appear in the ideas, each once, with the spelling used in the notes. */
export function namesIn(ideas: readonly PoIdea[]): { customers: string[]; segments: string[] } {
  const pick = (f: (s: PoIdea["sources"][number]) => string) => {
    const m = new Map<string, string>();
    for (const i of ideas) for (const s of i.sources) { const v = f(s).trim(); if (v && !m.has(norm(v))) m.set(norm(v), v); }
    return [...m.values()].sort((a, b) => a.localeCompare(b));
  };
  return { customers: pick((s) => s.customer), segments: pick((s) => s.segment) };
}

// ---- customer weights --------------------------------------------------------------------------------

function WeightSelect({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <Select aria-label={`Weight of ${label}`} className="w-40" value={String(value)} onChange={(e) => onChange(Number(e.target.value))}>
      {Object.entries(WEIGHT_LABELS).map(([n, t]) => <option key={n} value={n}>{t}{n === "1" ? "" : ` (×${n})`}</option>)}
    </Select>
  );
}

export function WeightsButton({ ideas, weights, onChange }: { ideas: PoIdea[]; weights: Weights; onChange: (w: Weights) => void }) {
  const [open, setOpen] = useState(false);
  const [listed, setListed] = useState<{ customers: string[]; segments: string[] }>({ customers: [], segments: [] });
  useEffect(() => { if (open) void call("customers_status").then((s) => setListed({ customers: s.rows.map((r) => r.customer.name), segments: s.rows.map((r) => r.customer.segment).filter(Boolean) })).catch(() => {}); }, [open]);
  const seen = namesIn(ideas);
  const merge = (a: string[], b: string[]) => { const m = new Map<string, string>(); for (const v of [...a, ...b]) if (!m.has(norm(v))) m.set(norm(v), v); return [...m.values()].sort((x, y) => x.localeCompare(y)); };
  const customers = merge(seen.customers, listed.customers), segments = merge(seen.segments, listed.segments);
  async function set(kind: "segments" | "customers", name: string, v: number) {
    const next: Weights = { segments: { ...weights.segments }, customers: { ...weights.customers } };
    next[kind][norm(name)] = v;
    try { onChange(await call("po_set_weights", next)); } catch (e) { toast(String(e), true); }
  }
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}><Icon name="scale" /> Customer weights</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[30rem]">
          <DialogTitle>How much each customer counts</DialogTitle>
          <DialogDescription>An idea asked for by a key account ranks above one asked for by several small customers. A customer’s own weight wins over its segment’s. Choose “Strongest proof first” in Sort to use it.</DialogDescription>
          <div className="flex max-h-[50vh] flex-col gap-2 overflow-y-auto">
            {segments.length === 0 && customers.length === 0 && <p className="m-0 text-sm text-muted-foreground">No customers yet. Tag a call or note with customer/Name (and segment/Name) and find ideas again.</p>}
            {segments.length > 0 && <h3 className="m-0 mt-1 text-sm font-semibold">Segments</h3>}
            {segments.map((s) => <div key={s} className="flex items-center justify-between gap-3 text-sm"><span className="truncate">{s}</span><WeightSelect label={s} value={weights.segments[norm(s)] ?? 1} onChange={(v) => void set("segments", s, v)} /></div>)}
            {customers.length > 0 && <h3 className="m-0 mt-2 text-sm font-semibold">Customers</h3>}
            {customers.map((s) => <div key={s} className="flex items-center justify-between gap-3 text-sm"><span className="truncate">{s}</span><WeightSelect label={s} value={weights.customers[norm(s)] ?? 1} onChange={(v) => void set("customers", s, v)} /></div>)}
          </div>
          <DialogFooter><Button variant="default" onClick={() => setOpen(false)}>Done</Button></DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// ---- close the loop ----------------------------------------------------------------------------------

/** Ideas you marked done: the customers who asked for them and have not been told yet. */
export function CloseLoop({ ideas, told, onTold }: { ideas: PoIdea[]; told: Record<string, string[]>; onTold: (t: Record<string, string[]>) => void }) {
  const loops = closeLoop(ideas, told);
  if (loops.length === 0) return null;
  async function mark(idea: PoIdea, customers: string[]) {
    try { onTold(await call("po_set_told", { title: idea.title, customers: [...(told[norm(idea.title)] ?? []), ...customers] })); } catch (e) { toast(String(e), true); }
  }
  async function task(idea: PoIdea, customer: string) {
    const f = productFiling();
    try {
      await call("create_task", { input: { title: `Tell ${customer}: “${idea.title}” is done`, notes: thanksMessage(customer, idea.title), status: "todo", priority: 0, due: null, time: null, parent: null, book: f.book, tags: f.tag ? [f.tag] : [] } });
      await mark(idea, [customer]);
      await reload();
      toast(`Task added for ${customer}`);
    } catch (e) { toast(String(e), true); }
  }
  const copy = (customer: string, idea: PoIdea) => void navigator.clipboard.writeText(thanksMessage(customer, idea.title)).then(() => toast("Message copied (Dutch)"), () => toast("Could not copy", true));
  return (
    <Card className="flex flex-col gap-3 p-4" aria-label="Tell customers">
      <div>
        <h3 className="m-0 text-sm font-semibold">Tell customers it is done</h3>
        <p className="m-0 mt-1 text-sm text-muted-foreground">These ideas are marked done. The customers below asked for them in a call or note and were not told yet.</p>
      </div>
      {loops.map((l) => (
        <div key={l.idea.title} className="flex flex-col gap-1.5 border-t border-border pt-3 first:border-t-0 first:pt-0">
          <div className="flex items-center gap-2 text-sm"><span className="grow font-medium">{l.idea.title}</span>
            {l.waiting.length > 1 && <Button variant="ghost" size="sm" onClick={() => void mark(l.idea, l.waiting)}>Mark all as told</Button>}</div>
          {l.waiting.map((c) => (
            <div key={c} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="min-w-32 grow">{c}</span>
              <Button variant="outline" size="sm" onClick={() => copy(c, l.idea)}>Copy message</Button>
              <Button variant="outline" size="sm" onClick={() => void task(l.idea, c)}>Add task</Button>
              <Button variant="ghost" size="sm" aria-label={`Mark ${c} as told`} onClick={() => void mark(l.idea, [c])}>Told</Button>
            </div>
          ))}
        </div>
      ))}
    </Card>
  );
}

// ---- one email, added by hand ------------------------------------------------------------------------

export function AddEmailButton({ ideas }: { ideas: PoIdea[] }) {
  const [open, setOpen] = useState(false);
  const [raw, setRaw] = useState("");
  const [customer, setCustomer] = useState("");
  const [segment, setSegment] = useState("");
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const known = namesIn(ideas);
  useEffect(() => { if (!open) { setRaw(""); setCustomer(""); setSegment(""); } }, [open]);
  async function save() {
    setBusy(true);
    try {
      await call("import_email", { raw, customer, segment });
      await reload();
      setOpen(false);
      toast(`Email added as a note about ${customer.trim()}. Press “Find ideas” to include it.`);
    } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  }
  async function pick(f: File | undefined) {
    if (!f) return;
    if (f.size > 2_000_000) { toast("This file is too large (2 MB at most)", true); return; }
    setRaw(await f.text());
  }
  return (
    <>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}><Icon name="mail" /> Add an email</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[34rem]">
          <DialogTitle>Add an email as a source</DialogTitle>
          <DialogDescription>You choose each email; nothing is read from your mailbox. Names, addresses, quoted replies and long numbers are removed, and the note keeps only the sender’s domain. Leave out emails with payroll or health details.</DialogDescription>
          <div className="flex flex-col gap-1.5 text-sm">
            <label htmlFor="po-email-text" className="text-muted-foreground">Email (a .eml file or pasted text)</label>
            <div className="flex flex-col gap-2">
              <textarea id="po-email-text" aria-label="Email text" className="min-h-32 w-full rounded-md border border-input bg-background p-2 text-sm" placeholder="Paste the email here" value={raw} onChange={(e) => setRaw(e.target.value)} />
              <div><input ref={file} type="file" accept=".eml,message/rfc822,text/plain" className="sr-only" aria-label="Choose an email file" onChange={(e) => { void pick(e.target.files?.[0]); e.target.value = ""; }} />
                <Button variant="ghost" size="sm" onClick={() => file.current?.click()}>Choose a .eml file</Button></div>
            </div>
          </div>
          <Field label="Customer">
            <Input aria-label="Customer" list="po-customers" value={customer} placeholder="For example Acme" onChange={(e) => setCustomer(e.target.value)} />
          </Field>
          <Field label="Segment (optional)">
            <Input aria-label="Segment" list="po-segments" value={segment} placeholder="For example Enterprise" onChange={(e) => setSegment(e.target.value)} />
          </Field>
          <datalist id="po-customers">{known.customers.map((c) => <option key={c} value={c} />)}</datalist>
          <datalist id="po-segments">{known.segments.map((c) => <option key={c} value={c} />)}</datalist>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="default" disabled={busy || !raw.trim() || !customer.trim()} onClick={() => void save()}>Add email</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export { NO_WEIGHTS };
