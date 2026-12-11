// Folder and tag pages: everything in one folder or with one tag.

import { monthShort } from "./dates";
import { S } from "./store";
import { eventRow, pageHeader, taskList } from "./tasks";
import { noteRows } from "./notes";
import { h } from "./ui";
import type { Route } from "./types";

// A folder includes its sub-folders.
function folderIds(id: string): string[] {
  const ids = [id];
  for (let i = 0; i < ids.length; i++) for (const b of S.side.books) if (b.parent === ids[i] && !ids.includes(b.id)) ids.push(b.id);
  return ids;
}

export function scopePage({ kind, id }: Route): HTMLElement[] {
  const isBook = kind === "book";
  const thing = id === undefined ? undefined : isBook ? S.bookById.get(id) : S.tagById.get(id);
  if (!thing) return [pageHeader("Not found", null), h("div", { class: "empty-note" }, "That folder or tag no longer exists.")];
  const books = isBook && id !== undefined ? folderIds(id) : [];
  const inScope = (x: { book: string | null; tags: string[] }) => (isBook ? x.book && books.includes(x.book) : id !== undefined && x.tags.includes(id));
  const tasks = S.tasks.filter(inScope);
  const events = S.events.filter(inScope);
  const notes = S.notes.filter(inScope);
  const section = (label: string, count: number, body: Node) => count > 0 && h("section", { class: "scope-section" }, h("h3", {}, label, h("span", { class: "muted" }, count)), body);
  const crumb = h("div", { class: "crumb" }, h("span", { class: "chip" }, isBook ? "Folders" : "Tags"), h("span", { class: "chip", vars: "color" in thing && thing.color ? { "--c": thing.color } : {} }, thing.name));
  const upcoming = events.filter((e) => e.date >= S.today);
  const nodes: (HTMLElement | false)[] = [
    crumb,
    pageHeader(thing.name, `${tasks.length} tasks · ${events.length} events · ${notes.length} notes`),
    section("Tasks", tasks.length, taskList(tasks)),
    section("Events", upcoming.length, h("div", { class: "list" }, upcoming.map((e) => eventRow(e, { showDate: true })))),
    section("Notes", notes.length, h("div", { class: "list" }, noteRows(notes))),
    !tasks.length && !events.length && !notes.length && h("div", { class: "empty-note" }, "Nothing here yet. Open a task, event or note and give it this " + (isBook ? "folder." : "tag.")),
  ];
  return nodes.filter((n): n is HTMLElement => n !== false);
}

export { monthShort };
