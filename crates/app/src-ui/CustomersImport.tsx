// Bulk import of customers from a CSV or Excel file. The file is read on this computer; the columns are recognised from their
// headings and every row is sorted into a company, a person at a company, or an individual customer. Nothing is saved until you confirm.

import { useRef, useState } from "react";
import type { CustomersStatus } from "./bindings/CustomersStatus";
import type { ImportPlan } from "./bindings/ImportPlan";
import { Alert } from "./components/ui/alert";
import { PlainNotesHint } from "./VaultEncryption";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from "./components/ui/dialog";
import { Icon } from "./components/ui/icon";
import { Select } from "./components/ui/select";
import { FIELD_LABELS, summaryText, toBase64 } from "./customers";
import { call, toast } from "./ui";

const MAX_BYTES = 5_000_000;

export function ImportButton({ onDone }: { onDone: (s: CustomersStatus) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<{ name: string; data: string } | null>(null);
  const [plan, setPlan] = useState<ImportPlan | null>(null);
  const [mapping, setMapping] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);

  async function choose(f: File | undefined) {
    if (!f) return;
    if (f.size > MAX_BYTES) { toast("This file is too large (5 MB at most)", true); return; }
    const data = toBase64(new Uint8Array(await f.arrayBuffer()));
    try {
      const p = await call("customers_import_plan", { data, fileName: f.name, mapping: null });
      setFile({ name: f.name, data }); setMapping(null); setPlan(p);
    } catch (e) { toast(String(e), true); }
  }
  async function remap(i: number, field: string) {
    if (!file || !plan) return;
    const next = plan.columns.map((c, k) => (k === i ? field : c.field));
    try { setPlan(await call("customers_import_plan", { data: file.data, fileName: file.name, mapping: next })); setMapping(next); } catch (e) { toast(String(e), true); }
  }
  async function apply() {
    if (!file) return;
    setBusy(true);
    try {
      const s = await call("customers_import_apply", { data: file.data, fileName: file.name, mapping });
      onDone(s); setPlan(null); setFile(null);
      toast("Customers imported");
    } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  }
  const total = plan ? plan.companies_new + plan.companies_updated + plan.individuals : 0;
  return (
    <>
      <input ref={input} type="file" accept=".csv,.tsv,.txt,.xlsx,.xls,text/csv" className="sr-only" aria-label="Choose a customer file" onChange={(e) => { void choose(e.target.files?.[0]); e.target.value = ""; }} />
      <Button variant="outline" onClick={() => input.current?.click()}><Icon name="upload" /> Import from file</Button>
      <Dialog open={plan !== null} onOpenChange={(o) => { if (!o) { setPlan(null); setFile(null); } }}>
        {plan && (
          <DialogContent className="w-[40rem] overflow-y-auto">
            <DialogTitle>Import customers from {file?.name}</DialogTitle>
            <DialogDescription>Read on this computer. Columns are recognised from their headings and every row is sorted for you. Rows about the same company are merged, and customers already on the list only get new people and domains; nothing is overwritten.</DialogDescription>
            <p className="m-0 text-sm font-medium" role="status">{total === 0 ? "Nothing to import yet." : summaryText(plan)}</p>
            <PlainNotesHint what="customer notes you add later are readable by any program (the customer list itself is always encrypted)" />
            {plan.notes.map((t) => <Alert key={t}>{t}</Alert>)}
            <div className="flex flex-col gap-1.5">
              <div className="text-sm text-muted-foreground">What each column is (change it if a guess is wrong)</div>
              {plan.columns.map((c, i) => (
                <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="min-w-32 font-medium">{c.header || `Column ${i + 1}`}</span>
                  <span className="min-w-0 grow truncate text-xs text-muted-foreground">{c.blocked ? "Private data: never imported" : c.sample.join(" · ")}</span>
                  <Select aria-label={`What ${c.header || `column ${i + 1}`} holds`} className="w-52" value={c.field} disabled={c.blocked} onChange={(e) => void remap(i, e.target.value)}>
                    {Object.entries(FIELD_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                  </Select>
                </div>
              ))}
            </div>
            {plan.items.length > 0 && (
              <div className="flex max-h-48 flex-col gap-1 overflow-y-auto rounded-lg border border-border p-2 text-sm" aria-label="What will be imported">
                {plan.items.slice(0, 40).map((it) => (
                  <div key={it.kind + it.name} className="flex items-center gap-2">
                    <span className="grow truncate">{it.name}{it.kind === "person" && <span className="ml-2 text-xs text-muted-foreground">Individual</span>}{it.contacts > 0 && <span className="ml-2 text-xs text-muted-foreground">{it.contacts} {it.contacts === 1 ? "person" : "people"}</span>}</span>
                    <Badge variant={it.status === "new" ? "green" : undefined}>{it.status === "new" ? "New" : "Updated"}</Badge>
                  </div>
                ))}
                {plan.items.length > 40 && <div className="text-xs text-muted-foreground">and {plan.items.length - 40} more</div>}
              </div>
            )}
            <p className="m-0 text-xs text-muted-foreground">Only company names, people’s names, roles and work emails, segments and domains are imported. Do not import payroll, bank, ID or health details. This stays on this computer.</p>
            <DialogFooter>
              <Button variant="ghost" onClick={() => { setPlan(null); setFile(null); }}>Cancel</Button>
              <Button variant="default" disabled={busy || total === 0} onClick={() => void apply()}>Import {total} customer{total === 1 ? "" : "s"}</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </>
  );
}
