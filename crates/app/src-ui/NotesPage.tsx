// The Notes table: tabs (All, Favorites, Trash), search, and a button for a new note.
// The editor itself lives in the side panel (notes.ts).

import { useEffect, useState } from "react";
import type { NoteSummary } from "./api";
import { createNote, getNotesTab, setNotesTab, type NotesTab } from "./notes";
import { S } from "./store";
import { call } from "./ui";
import { NoteRow } from "./components/note-row";
import { Button } from "./components/ui/button";
import { Empty } from "./components/ui/empty";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { PageHeader } from "./components/ui/page-header";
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
  const list = found ?? base;
  return (
    <>
      <PageHeader title="Notes">
        <Button variant="default" title="New note" aria-label="New note" onClick={() => void createNote()}><Icon name="plus" /> New note</Button>
      </PageHeader>
      <Tabs<NotesTab> label="Notes" value={tab} onValueChange={(v) => { setNotesTab(v); bump((n) => n + 1); }}
        tabs={[{ value: "all", label: "All", count: S.notes.length }, { value: "favorites", label: "Favorites", count: S.notes.filter((n) => n.pinned).length }, { value: "trash", label: "Trash", count: S.trashed.length }]} />
      <Input type="search" className="search-input mb-3" placeholder="Search notes…  notebook: tag: is:pinned" aria-label="Search notes" autoComplete="off" value={query} onChange={(e) => setQuery(e.target.value)} />
      <div className="list notes-list">
        {list.length === 0 ? <Empty>{tab === "trash" ? "The trash is empty." : "No notes found."}</Empty> : list.map((n) => <NoteRow key={n.id} n={n} trashed={tab === "trash"} />)}
      </div>
    </>
  );
}
