// The Notes table: tabs (All, Favorites, Trash), search, and a button for a new note.
// The editor itself lives in the side panel (notes.ts).

import { Checkbox } from "./components/ui/checkbox";
import { useEffect, useState } from "react";
import type { NoteSummary } from "./api";
import { createNote, getNotesTab, setNotesTab, type NotesTab } from "./notes";
import { S, noProductLens, reload } from "./store";
import { call, toast } from "./ui";
import { NoteRow } from "./components/note-row";
import { Button } from "./components/ui/button";
import { Empty } from "./components/ui/empty";
import { Icon } from "./components/ui/icon";
import { PageHeader } from "./components/ui/page-header";
import { Select } from "./components/ui/select";
import { SearchField } from "./components/search-field";
import { Tabs } from "./components/ui/tabs";

const FILTER = { all: "all", favorites: "pinned", trash: "trash" } as const;

export function NotesPage() {
  const [, bump] = useState(0);
  const tab = getNotesTab();
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<NoteSummary[] | null>(null);

  // Search runs in the backend (notebook:, tag:, is:pinned), after a short pause in typing.
  useEffect(() => {
    if (!query.trim()) { setFound(null); return; }
    let stale = false;
    const t = setTimeout(() => { call("list_notes", { filter: { kind: FILTER[tab] }, query }).then((r) => { if (!stale) setFound(r); }).catch(() => {}); }, 150);
    return () => { stale = true; clearTimeout(t); };
  }, [query, tab]);

  const base = tab === "trash" ? S.trashed : tab === "favorites" ? S.notes.filter((n) => n.pinned) : S.notes;
  const scoped = S.products.active ? new Set(S.notes.map((x) => x.id)) : null; // search runs on every note: keep to the product
  const list = found ? (scoped ? found.filter((x) => scoped.has(x.id)) : found) : base;
  return (
    <>
      <PageHeader title="Notes">
        <Button variant="default" title="New note" aria-label="New note" onClick={() => void createNote()}><Icon name="plus" /> New note</Button>
      </PageHeader>
      {noProductLens() && S.notes.length > 0 && <AssignBanner ids={S.notes.map((x) => x.id)} />}
      <Tabs<NotesTab> label="Notes" value={tab} onValueChange={(v) => { setNotesTab(v); bump((n) => n + 1); }}
        tabs={[{ value: "all", label: "All", count: S.notes.length }, { value: "favorites", label: "Favorites", count: S.notes.filter((n) => n.pinned).length }, { value: "trash", label: "Trash", count: S.trashed.length }]} />
      <SearchField className="mb-3" placeholder="Search notes, or try tag: and is:pinned" aria-label="Search notes" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="list notes-list">
        {list.length === 0 ? <Empty>{tab === "trash" ? "The trash is empty." : "No notes found."}</Empty> : list.map((n) => <NoteRow key={n.id} n={n} trashed={tab === "trash"} />)}
      </div>
    </>
  );
}

/** In "No product": give these notes a product (they are tagged, not moved). */
function AssignBanner({ ids }: { ids: string[] }) {
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [move, setMove] = useState(false);
  const products = S.products.products;
  if (products.length === 0) return null;
  const assign = async () => {
    if (!to) return;
    setBusy(true);
    try { const n = await call("products_assign", { ids, id: to, moveNotes: move }); await reload(); toast(`${n} note${n === 1 ? "" : "s"} ${move ? "tagged and moved" : "tagged"}`); setTo(""); } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  };
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border p-3 text-sm">
      <span className="grow">These {ids.length} note{ids.length === 1 ? "" : "s"} belong to no product.</span>
      <Select aria-label="Product to give them" className="w-48" value={to} onChange={(e) => setTo(e.target.value)}>
        <option value="">Choose a product</option>
        {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
      </Select>
      <label className="flex items-center gap-2" title="Off: the notes only get the product's tag and stay where they are. On: they are also moved into the product's notebook (meetings into its Meetings folder)."><Checkbox checked={move} onCheckedChange={setMove} aria-label="Also move them into the product's notebook" />Also move them into its notebook</label>
      <Button variant="default" disabled={!to || busy} onClick={() => void assign()}>Give all to this product</Button>
    </div>
  );
}
