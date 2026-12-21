// First-time setup for products (shown on the Product page until one exists) and the list in Settings > Products.

import { useEffect, useState } from "react";
import type { Product } from "./bindings/Product";
import { call, toast } from "./ui";
import { S, reload } from "./store";
import { Button, Chip } from "./components/ui/button";
import { HostingCard, RepoList } from "./ProductRepos";
import { Input } from "./components/ui/input";
import { Checkbox } from "./components/ui/checkbox";
import { Monogram } from "./ProductSwitcher";

interface Draft { name: string; about: string; jira: string[]; spaces: string[]; book: string | null }
const blank = (): Draft => ({ name: "", about: "", jira: [], spaces: [], book: null });

/** Notebooks that could already be one product's: top-level ones that Noteforge itself does not use. */
const candidateBooks = () => S.side.books.filter((b) => b.parent === null && !["Products", "Meetings", "Recaps"].includes(b.name));

/** Project keys that appear in the Jira issues loaded now (`PAY-12` gives `PAY`). */
const jiraProjectsSeen = (): string[] => [...new Set(S.tasks.filter((t) => t.id.startsWith("j:")).map((t) => t.id.slice(2).split("-")[0]!).filter(Boolean))].sort();

export function ProductsSetup({ onDone }: { onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [drafts, setDrafts] = useState<Draft[]>([blank()]);
  const [spaces, setSpaces] = useState<string[]>([]); // the Confluence spaces already chosen in Settings
  const [busy, setBusy] = useState(false);
  const projects = jiraProjectsSeen();
  useEffect(() => { void call("confluence_status").then((s) => setSpaces(s.connected ? s.spaces : [])).catch(() => {}); }, []);
  const set = (i: number, patch: Partial<Draft>) => setDrafts((d) => d.map((x, k) => (k === i ? { ...x, ...patch } : x)));
  const named = drafts.filter((d) => d.name.trim().length >= 2);
  const toggle = (list: string[], v: string) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const hasSources = projects.length > 0 || spaces.length > 0;

  const create = async () => {
    setBusy(true);
    try {
      for (const d of named) {
        const st = await call("products_create", { name: d.name, about: d.about, book: d.book });
        const made = st.products.find((p: Product) => p.id === st.active)!;
        if (d.jira.length || d.spaces.length || d.about.trim()) await call("products_update", { id: made.id, about: d.about, jiraProjects: d.jira, confluenceSpaces: d.spaces });
      }
      // the first one you named is the one you start in
      const first = (await call("products_status")).products.find((p) => p.name.toLowerCase() === named[0]!.name.trim().toLowerCase());
      if (first) await call("products_set_active", { id: first.id });
      await reload();
      setStep(2);
    } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  };

  return (
    <section className="mx-auto mt-10 flex max-w-xl flex-col gap-6" aria-label="Set up your products">
      {step === 0 && (
        <>
          <h2 className="m-0 text-2xl font-semibold leading-tight">Which product do you work on?</h2>
          <p className="m-0 text-muted-foreground">Noteforge then finds ideas, answers and tasks for that product only. Everything stays on this computer.</p>
          <div className="flex flex-col gap-5">
            {drafts.map((d, i) => (
              <div key={i} className="flex flex-col gap-2">
                <Input aria-label={`Product ${i + 1} name`} placeholder="Product name, for example Payslip portal" maxLength={60} value={d.name} autoFocus={i === drafts.length - 1} onChange={(e) => set(i, { name: e.target.value })} />
                <Input aria-label={`What product ${i + 1} is for`} placeholder="Who uses it and what for (optional)" maxLength={400} value={d.about} onChange={(e) => set(i, { about: e.target.value })} />
              </div>
            ))}
          </div>
          {candidateBooks().length > 0 && (
            <div className="flex flex-col gap-2" role="group" aria-label="Use an existing notebook">
              <span className="text-sm text-muted-foreground">Already have a notebook for it? Its notes then belong to the product.</span>
              <div className="flex flex-wrap gap-2">
                {candidateBooks().map((b) => <Chip key={b.id} onClick={() => set(drafts.length - 1, { name: drafts[drafts.length - 1]!.name || b.name, book: b.id })}>{b.name}{drafts.some((d) => d.book === b.id) ? " ✓" : ""}</Chip>)}
              </div>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="default" disabled={named.length === 0} onClick={() => setStep(hasSources ? 1 : -1)}>Continue</Button>
            <Button variant="ghost" disabled={drafts.length >= 6 || !drafts[drafts.length - 1]!.name.trim()} onClick={() => setDrafts((d) => [...d, blank()])}>I work on another product too</Button>
          </div>
        </>
      )}
      {step === 1 && (
        <>
          <h2 className="m-0 text-2xl font-semibold leading-tight">Where does it live?</h2>
          <p className="m-0 text-muted-foreground">Tick what belongs to each product, so ideas are compared with the right backlog and documentation. You can skip this and do it later in Settings.</p>
          {named.map((d, i) => {
            const idx = drafts.indexOf(d);
            return (
              <fieldset key={i} className="m-0 flex flex-col gap-2 rounded-xl border border-border p-4">
                <legend className="px-1 text-sm font-semibold">{d.name.trim()}</legend>
                {projects.length > 0 && <div className="text-xs text-muted-foreground">Jira projects</div>}
                {projects.map((k) => (
                  <label key={k} className="flex items-center gap-2 text-sm"><Checkbox aria-label={`${d.name.trim()}: Jira project ${k}`} checked={d.jira.includes(k)} onCheckedChange={() => set(idx, { jira: toggle(d.jira, k) })} />{k}</label>
                ))}
                {spaces.length > 0 && <div className="mt-1 text-xs text-muted-foreground">Confluence spaces</div>}
                {spaces.map((k) => (
                  <label key={k} className="flex items-center gap-2 text-sm"><Checkbox aria-label={`${d.name.trim()}: Confluence space ${k}`} checked={d.spaces.includes(k)} onCheckedChange={() => set(idx, { spaces: toggle(d.spaces, k) })} />{k}</label>
                ))}
              </fieldset>
            );
          })}
          <div className="flex gap-3">
            <Button variant="default" disabled={busy} onClick={() => void create()}>{busy ? "Creating…" : "Create"}</Button>
            <Button variant="ghost" onClick={() => setStep(0)}>Back</Button>
          </div>
        </>
      )}
      {step === -1 && <Creating onStart={create} />}
      {step === 2 && (
        <>
          <h2 className="m-0 text-2xl font-semibold leading-tight">{named.length > 1 ? "Your products are ready" : `${named[0]?.name.trim()} is ready`}</h2>
          <p className="m-0 text-muted-foreground">Each product has its own notebook under Products and a <b>product/</b> tag. Notes, tasks and recordings you make while a product is selected are filed there automatically. Switch product from the top bar, any time.</p>
          <div><Button variant="default" onClick={onDone}>Find ideas for {named[0]?.name.trim()}</Button></div>
        </>
      )}
    </section>
  );
}

/** No Jira or Confluence to choose from: create straight away. */
function Creating({ onStart }: { onStart: () => Promise<void> }) {
  useEffect(() => { void onStart(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <p className="text-muted-foreground">Creating…</p>;
}

/** Settings > Products: change what each product is for and where it lives, or remove it from the list (its notes stay). */
export function ProductsSettings() {
  const [, tick] = useState(0);
  const [saving, setSaving] = useState("");
  useEffect(() => { void call("products_status").then((p) => { S.products = p; tick((n) => n + 1); }).catch(() => {}); }, []);
  const products = S.products.products;
  const apply = async (f: () => Promise<typeof S.products>) => { try { S.products = await f(); await reload(); tick((n) => n + 1); } catch (e) { toast(String(e), true); } finally { setSaving(""); } };
  if (products.length === 0) return <p className="text-sm text-muted-foreground">No products yet. Use “New product…” in the product menu at the top, or open Product.</p>;
  return (
    <div className="flex flex-col gap-3">
      <HostingCard />
      {products.map((p) => <ProductRow key={p.id + p.about + p.jira_projects.join() + p.confluence_spaces.join()} p={p} busy={saving === p.id} onSave={(about, jira, spaces) => { setSaving(p.id); void apply(() => call("products_update", { id: p.id, about, jiraProjects: jira, confluenceSpaces: spaces })); }} onDelete={() => void apply(() => call("products_delete", { id: p.id }))} />)}
    </div>
  );
}

const listOf = (s: string) => s.split(/[,\s]+/).map((x) => x.trim()).filter(Boolean);

function ProductRow({ p, busy, onSave, onDelete }: { p: Product; busy: boolean; onSave: (about: string, jira: string[], spaces: string[]) => void; onDelete: () => void }) {
  const [about, setAbout] = useState(p.about);
  const [jira, setJira] = useState(p.jira_projects.join(", "));
  const [spaces, setSpaces] = useState(p.confluence_spaces.join(", "));
  const changed = about !== p.about || jira !== p.jira_projects.join(", ") || spaces !== p.confluence_spaces.join(", ");
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-border p-4">
      <div className="flex items-center gap-2 font-semibold"><Monogram product={p} size={24} />{p.name}</div>
      <Input aria-label={`What ${p.name} is for`} placeholder="Who uses it and what for" value={about} maxLength={400} onChange={(e) => setAbout(e.target.value)} />
      <Input aria-label={`Jira projects of ${p.name}`} placeholder="Jira projects, for example PAY, HR2 (empty: all Jira issues)" value={jira} onChange={(e) => setJira(e.target.value)} />
      <Input aria-label={`Confluence spaces of ${p.name}`} placeholder="Confluence spaces, for example PAY (empty: every space you chose)" value={spaces} onChange={(e) => setSpaces(e.target.value)} />
      <RepoList id={p.id} repos={p.repos} onChange={() => window.dispatchEvent(new Event("nf-repos"))} />
      <div className="flex gap-2">
        <Button variant="default" disabled={busy || !changed} onClick={() => onSave(about, listOf(jira), listOf(spaces))}>Save</Button>
        <Button onClick={onDelete} title="Removes it from the list. Its notes, notebook and tag stay.">Remove product</Button>
      </div>
    </div>
  );
}
