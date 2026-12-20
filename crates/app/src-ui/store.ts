// The app's data, loaded from the backend and shared by every page. Pages read `S`, and call
// `reload()` after a change; subscribers (the shell) then re-render.

import type { BookView, EventView, NoteSummary, Sidebar, TagView, TaskView } from "./api";
import type { Product } from "./bindings/Product";
import type { ProductsStatus } from "./bindings/ProductsStatus";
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
  products: ProductsStatus;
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
  products: { products: [], active: null },
};

let productsLoaded = false;
/** Whether the list of products has been read yet (before that, an empty list means nothing). */
export const productsKnown = (): boolean => productsLoaded;

/** The product that is the context now, or null when all products are shown. */
export const activeProduct = (): Product | null => S.products.products.find((p) => p.id === S.products.active) ?? null;

/** True when the context is "No product". */
export const noProductLens = (): boolean => S.products.active === "none";

/** Where something created now should go: the active product's notebook and tag (both null with all products). */
export const productFiling = (): { book: string | null; tag: string | null } => { const p = activeProduct(); return { book: p?.book ?? null, tag: p?.tag ?? null }; };

/** Jira issue `PAY-12` belongs to a product that lists project `PAY`; a product without projects keeps every issue. */
export const inProject = (taskId: string, p: Product): boolean => p.jira_projects.length === 0 || p.jira_projects.some((k) => taskId.replace(/^j:/, "").startsWith(k + "-"));

type Listener = (from: string) => void;
const listeners = new Set<Listener>();
export const subscribe = (fn: Listener) => { listeners.add(fn); return () => listeners.delete(fn); };

// `from` names who made the change, so a panel that is mid-edit can skip re-rendering itself.
export async function reload(from = ""): Promise<void> {
  S.today = ymd(new Date());
  const [side, allTasks, events, allNotes, trashed, products] = await Promise.all([
    call("sidebar"), call("list_tasks"), call("list_events"),
    call("list_notes", { filter: { kind: "all" }, query: "" }), call("list_notes", { filter: { kind: "trash" }, query: "" }),
    call("products_status"),
  ]);
  S.products = products;
  productsLoaded = true;
  // A notebook and everything below it; whether an item is filed in a product (by its tag or its notebook).
  const within = (root: string | null): Set<string> => {
    const out = new Set<string>(root ? [root] : []);
    for (let grew = true; grew;) { grew = false; for (const b of side.books) if (b.parent && out.has(b.parent) && !out.has(b.id)) { out.add(b.id); grew = true; } }
    return out;
  };
  const mine = (p: Product, e: { book?: string | null; tags: string[] }) => (p.tag !== null && e.tags.includes(p.tag)) || (p.book !== null && !!e.book && within(p.book).has(e.book));
  // With a product as the context, only its notes and tasks are shown (everything else is one click away under "All products").
  let notes = allNotes, tasks = allTasks;
  const product = activeProduct();
  if (products.active) { // a product, or "none" (what belongs to no product)
    const m = await call("products_members", { id: products.active });
    const noteIds = new Set(m.notes), taskIds = new Set(m.tasks);
    // The examples (tag "sample", the Examples folder) stay visible in a product: they are there to learn from, and removing them is one click.
    const sample = product ? side.tags.find((t) => t.name.toLowerCase() === "sample")?.id : undefined;
    const isExample = (e: { book?: string | null; tags: string[] }) => sample !== undefined && e.tags.includes(sample) && !products.products.some((p) => mine(p, e)); // examples that belong to no product
    notes = allNotes.filter((n) => noteIds.has(n.id) || isExample(n));
    tasks = allTasks.filter((t) => (t.id.startsWith("j:") ? !product || inProject(t.id, product) : taskIds.has(t.id) || isExample(t)));
  }
  let shownEvents = events, shownSide = side;
  if (products.active) {
    // The calendar shows every event (it is a map of your time) and labels the ones filed in a product. With "Only this product" on, events
    // that belong to another product are hidden; events without a product and Google events always stay.
    const ofAny = (e: { book?: string | null; tags: string[] }) => products.products.some((p) => mine(p, e));
    if (calendarOnlyProduct()) shownEvents = events.filter((e) => e.id.startsWith("g:") || (product ? mine(product, e) || !ofAny(e) : !ofAny(e)));
    // The sidebar counts are of what is shown.
    const bookIds = new Map<string, Set<string>>(side.books.map((b) => [b.id, within(b.id)]));
    shownSide = {
      ...side, total: notes.length, pinned: notes.filter((n) => n.pinned).length, unfiled: notes.filter((n) => !n.book).length,
      books: side.books.map((b) => ({ ...b, count: notes.filter((n) => n.book && bookIds.get(b.id)!.has(n.book)).length })),
      tags: side.tags.map((t) => ({ ...t, count: notes.filter((n) => n.tags.includes(t.id)).length })),
    };
  }
  S.side = shownSide;
  S.tasks = tasks;
  S.events = shownEvents;
  S.notes = notes;
  S.trashed = trashed;
  S.tagById = new Map(side.tags.map((t) => [t.id, t])); // lookups by id keep every notebook and tag
  S.bookById = new Map(side.books.map((b) => [b.id, b]));
  const byRecent = [...notes].sort((a, b) => b.updated_ms - a.updated_ms);
  S.recent = byRecent.slice(0, 5);
  S.favorites = notes.filter((n) => n.pinned);
  for (const fn of listeners) fn(from);
}

export const tasksOn = (date: string) => S.tasks.filter((t) => t.due === date && !t.parent);
const ONLY_KEY = "nf.cal.only";
/** "Only this product" on the calendar: hides events filed in another product. Off by default. */
export const calendarOnlyProduct = (): boolean => { try { return localStorage.getItem(ONLY_KEY) === "1"; } catch { return false; } };
export async function setCalendarOnlyProduct(on: boolean): Promise<void> {
  try { if (on) localStorage.setItem(ONLY_KEY, "1"); else localStorage.removeItem(ONLY_KEY); } catch { /* the choice just is not remembered */ }
  await reload();
}

/** The product an event is filed in (by its tag or notebook), if any. */
export function productOfEvent(e: { book?: string | null; tags: string[] }): Product | null {
  const under = (root: string): Set<string> => {
    const out = new Set<string>([root]);
    for (let grew = true; grew;) { grew = false; for (const b of S.side.books) if (b.parent && out.has(b.parent) && !out.has(b.id)) { out.add(b.id); grew = true; } }
    return out;
  };
  return S.products.products.find((p) => (p.tag !== null && e.tags.includes(p.tag)) || (p.book !== null && !!e.book && under(p.book).has(e.book))) ?? null;
}

export const eventsOn = (date: string) => S.events.filter((e) => e.date === date);
export const subtasksOf = (id: string) => S.tasks.filter((t) => t.parent === id);
