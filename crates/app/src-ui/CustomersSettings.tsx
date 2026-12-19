// Your customer list: who you talk to, their email domains, and when you last spoke. Used to recognise the customer of a call
// (the invitation's company domains and the title are compared with this list) and to keep track of who you have not contacted.
// Business names and domains only: no people and no email addresses.

import { useEffect, useState } from "react";
import type { Customer } from "./bindings/Customer";
import type { CustomerRow } from "./bindings/CustomerRow";
import type { CustomersStatus } from "./bindings/CustomersStatus";
import { Button } from "./components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "./components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu";
import { Field } from "./components/ui/field";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { Select } from "./components/ui/select";
import { S, reload } from "./store";
import { ask, call, toast } from "./ui";

const DAY = 86_400_000;
const listOf = (s: string) => s.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);
const namesOf = (s: string) => s.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);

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

function CustomerDialog({ initial, onClose, onSave }: { initial: Customer | null; onClose: () => void; onSave: (c: Customer) => Promise<void> }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [segment, setSegment] = useState(initial?.segment ?? "");
  const [domains, setDomains] = useState(initial?.domains.join(", ") ?? "");
  const [aliases, setAliases] = useState(initial?.aliases.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="w-[30rem]">
        <DialogTitle>{initial ? `Edit ${initial.name}` : "Add a customer"}</DialogTitle>
        <DialogDescription>Business details only. A call is recognised when an attendee’s email domain is on the list, or when the title names the customer.</DialogDescription>
        <Field label="Name"><Input aria-label="Customer name" value={name} maxLength={60} placeholder="For example Acme" onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Segment (optional)"><Input aria-label="Customer segment" value={segment} maxLength={60} placeholder="For example Enterprise" onChange={(e) => setSegment(e.target.value)} /></Field>
        <Field label="Email domains"><Input aria-label="Email domains" value={domains} placeholder="acme.example, acme.nl" onChange={(e) => setDomains(e.target.value)} /></Field>
        <Field label="Other names (optional)"><Input aria-label="Other names" value={aliases} placeholder="Acme Corp, ACME BV" onChange={(e) => setAliases(e.target.value)} /></Field>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="default" disabled={busy || name.trim().length < 2} onClick={() => { setBusy(true); void onSave({ name, segment, domains: listOf(domains), aliases: namesOf(aliases), contacted_ms: initial?.contacted_ms ?? 0 }).finally(() => setBusy(false)); }}>{initial ? "Save" : "Add customer"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CustomersSettings() {
  const [st, setSt] = useState<CustomersStatus | null>(null);
  const [filter, setFilter] = useState<ContactFilter>("all");
  const [edit, setEdit] = useState<Customer | "new" | null>(null);
  useEffect(() => { void call("customers_status").then(setSt).catch((e) => toast(String(e), true)); }, []);
  const run = async (f: () => Promise<CustomersStatus>) => { try { setSt(await f()); } catch (e) { toast(String(e), true); } };
  const rows = st ? filterRows(st.rows, filter, Date.now()) : [];
  async function save(c: Customer) {
    const original = edit && edit !== "new" ? edit.name : null;
    try { setSt(await call("customers_save", { original, customer: c })); setEdit(null); } catch (e) { toast(String(e), true); }
  }
  async function remove(name: string) {
    if (await ask({ title: `Remove ${name}?`, text: "Only the list entry goes. Notes about this customer and their tags stay.", ok: "Remove" })) await run(() => call("customers_delete", { name }));
  }
  async function addAll(names: string[]) {
    let last: CustomersStatus | null = null;
    try { for (const name of names) last = await call("customers_save", { original: null, customer: { name, segment: "", domains: [], aliases: [], contacted_ms: 0 } }); if (last) setSt(last); } catch (e) { toast(String(e), true); }
  }
  if (!st) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return (
    <div className="flex flex-col gap-3">
      {st.unlisted.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-muted/40 p-3 text-sm">
          <span className="grow">{st.unlisted.length} customer{st.unlisted.length === 1 ? "" : "s"} appear in your notes but not on this list: {st.unlisted.slice(0, 6).join(", ")}{st.unlisted.length > 6 ? "…" : ""}</span>
          <Button size="sm" onClick={() => void addAll(st.unlisted)}>Add them</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="default" onClick={() => setEdit("new")}><Icon name="plus" /> Add customer</Button>
        {st.rows.length > 0 && (
          <Select aria-label="Show customers" className="w-56" value={filter} onChange={(e) => setFilter(e.target.value as ContactFilter)}>
            <option value="all">All customers ({st.rows.length})</option>
            <option value="stale">Not contacted in 30 days</option>
            <option value="never">Never contacted</option>
          </Select>
        )}
      </div>
      {st.rows.length === 0 && <p className="m-0 text-sm text-muted-foreground">No customers yet. Add the customers you talk to; calls with them are then recognised and tagged for you, and the speech engine learns how their names are spelled.</p>}
      {st.rows.length > 0 && rows.length === 0 && <p className="m-0 text-sm text-muted-foreground">Everyone has been contacted recently.</p>}
      {rows.map((r) => (
        <div key={r.customer.name} className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-3">
          <div className="min-w-48 grow">
            <div className="font-semibold">{r.customer.name}{r.customer.segment && <span className="ml-2 text-xs font-normal text-muted-foreground">{r.customer.segment}</span>}</div>
            <div className={"text-sm " + (r.last_contact_ms ? "text-muted-foreground" : "text-foreground")}>{contactText(r)}</div>
            <div className="truncate text-xs text-muted-foreground">{r.customer.domains.length ? r.customer.domains.join(", ") : "No email domain yet, so calls are recognised by name only"}</div>
          </div>
          <Button size="sm" onClick={() => void run(() => call("customers_mark_contacted", { name: r.customer.name }))} title="Use after a call or email that is not in Noteforge">Contacted today</Button>
          <Button size="sm" variant="ghost" aria-label={`Edit ${r.customer.name}`} onClick={() => setEdit(r.customer)}>Edit</Button>
          <Button size="sm" variant="ghost" aria-label={`Remove ${r.customer.name}`} onClick={() => void remove(r.customer.name)}>Remove</Button>
        </div>
      ))}
      {edit && <CustomerDialog initial={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSave={save} />}
    </div>
  );
}

/** On a saved meeting: the customer it is about, or a menu to pick one (the ones the note mentions first). */
export function CustomerPicker({ id, tags }: { id: string; tags: string[] }) {
  const [rows, setRows] = useState<CustomerRow[]>([]);
  const [mentioned, setMentioned] = useState<string[]>([]);
  const [chosen, setChosen] = useState("");
  const current = tags.map((t) => S.tagById.get(t)?.name ?? "").find((n) => n.startsWith("customer/"))?.slice("customer/".length).replace(/-/g, " ") ?? "";
  useEffect(() => {
    void call("customers_status").then((s) => setRows(s.rows)).catch(() => {});
    void call("customers_suggest", { id }).then(setMentioned).catch(() => {});
  }, [id, current]);
  if (rows.length === 0 && !current) return null;
  async function pick(name: string) {
    try { await call("customers_tag_note", { id, name }); setChosen(name); await reload(); toast(`Tagged with customer ${name}`); } catch (e) { toast(String(e), true); }
  }
  const label = chosen || current;
  const order = [...mentioned, ...rows.map((r) => r.customer.name).filter((n) => !mentioned.includes(n))];
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button size="sm" variant={label || !mentioned.length ? "ghost" : "outline"} aria-label={label ? `Customer: ${label}` : "Choose the customer"}>
          <Icon name="user" className="size-3.5" />{label ? label : mentioned.length ? `Customer: ${mentioned[0]}?` : "Customer"}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {order.map((n) => <DropdownMenuItem key={n} onSelect={() => void pick(n)}>{n}{mentioned.includes(n) && <span className="ml-auto text-xs text-muted-foreground">mentioned</span>}</DropdownMenuItem>)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
