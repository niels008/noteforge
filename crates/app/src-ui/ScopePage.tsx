// Folder and tag pages: everything in one folder (and its sub-folders) or with one tag.

import type { ReactNode } from "react";
import { S } from "./store";
import type { Route } from "./types";
import { EventRow } from "./components/task-row";
import { NoteRow } from "./components/note-row";
import { Badge } from "./components/ui/badge";
import { Empty } from "./components/ui/empty";
import { PageHeader } from "./components/ui/page-header";
import { TaskList } from "./TaskPages";

function folderIds(id: string): string[] {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const b of S.side.books) if (b.parent === ids[i] && !ids.includes(b.id)) ids.push(b.id);
  return ids;
}

const Section = ({ label, count, children }: { label: string; count: number; children: ReactNode }) =>
  count > 0 ? <section className="scope-section"><h3>{label}<span className="muted">{count}</span></h3>{children}</section> : null;

export function ScopePage({ kind, id }: Route) {
  const isBook = kind === "book";
  const thing = id === undefined ? undefined : isBook ? S.bookById.get(id) : S.tagById.get(id);
  if (!thing) return <><PageHeader title="Not found" /><Empty>That folder or tag no longer exists.</Empty></>;
  const books = isBook && id !== undefined ? folderIds(id) : [];
  const inScope = (x: { book: string | null; tags: string[] }) => (isBook ? Boolean(x.book && books.includes(x.book)) : id !== undefined && x.tags.includes(id));
  const tasks = S.tasks.filter(inScope);
  const events = S.events.filter(inScope);
  const notes = S.notes.filter(inScope);
  const upcoming = events.filter((e) => e.date >= S.today);
  return (
    <>
      <div className="crumb"><Badge>{isBook ? "Folders" : "Tags"}</Badge><Badge>{thing.name}</Badge></div>
      <PageHeader title={thing.name} sub={`${tasks.length} tasks · ${events.length} events · ${notes.length} notes`} />
      <Section label="Tasks" count={tasks.length}><TaskList tasks={tasks} /></Section>
      <Section label="Events" count={upcoming.length}><div className="list">{upcoming.map((e) => <EventRow key={e.id} e={e} showDate />)}</div></Section>
      <Section label="Notes" count={notes.length}><div className="list">{notes.map((n) => <NoteRow key={n.id} n={n} />)}</div></Section>
      {!tasks.length && !events.length && !notes.length && <Empty>Nothing here yet. Open a task, event or note and give it this {isBook ? "folder." : "tag."}</Empty>}
    </>
  );
}
