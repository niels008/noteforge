// The app's data, loaded from the backend and shared by every page. Pages read `S`, and call
// `reload()` after a change; subscribers (the shell) then re-render.

import type { BookView, EventView, NoteSummary, Sidebar, TagView, TaskView } from "./api";
import { ymd } from "./dates";
import { call } from "./ui";

interface AppState {
  today: string;
  side: Sidebar;
  tasks: TaskView[];
  events: EventView[];
  notes: NoteSummary[]; // every live note
  trashed: NoteSummary[];
  recent: NoteSummary[]; // newest notes, for the sidebar
  favorites: NoteSummary[]; // pinned notes
  tagById: Map<string, TagView>;
  bookById: Map<string, BookView>;
}

export const S: AppState = {
  today: ymd(new Date()),
  side: { total: 0, pinned: 0, unfiled: 0, trash: 0, books: [], tags: [] },
  tasks: [],
  events: [],
  notes: [],
  trashed: [],
  recent: [],
  favorites: [],
  tagById: new Map(),
  bookById: new Map(),
};

type Listener = (from: string) => void;
const listeners = new Set<Listener>();
export const subscribe = (fn: Listener) => { listeners.add(fn); return () => listeners.delete(fn); };

// `from` names who made the change, so a panel that is mid-edit can skip re-rendering itself.
export async function reload(from = ""): Promise<void> {
  S.today = ymd(new Date());
  const [side, tasks, events, notes, trashed] = await Promise.all([
    call("sidebar"), call("list_tasks"), call("list_events"),
    call("list_notes", { filter: { kind: "all" }, query: "" }), call("list_notes", { filter: { kind: "trash" }, query: "" }),
  ]);
  S.side = side;
  S.tasks = tasks;
  S.events = events;
  S.notes = notes;
  S.trashed = trashed;
  S.tagById = new Map(side.tags.map((t) => [t.id, t]));
  S.bookById = new Map(side.books.map((b) => [b.id, b]));
  const byRecent = [...notes].sort((a, b) => b.updated_ms - a.updated_ms);
  S.recent = byRecent.slice(0, 5);
  S.favorites = notes.filter((n) => n.pinned);
  for (const fn of listeners) fn(from);
}

export const tasksOn = (date: string) => S.tasks.filter((t) => t.due === date && !t.parent);
export const eventsOn = (date: string) => S.events.filter((e) => e.date === date);
export const subtasksOf = (id: string) => S.tasks.filter((t) => t.parent === id);
