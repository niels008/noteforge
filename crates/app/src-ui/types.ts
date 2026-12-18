// Shared names for the app's own concepts. Data shapes that come from Rust live in ./api (generated from the structs).

export type Page = "today" | "upcoming" | "calendar" | "notes" | "meetings" | "ask" | "brief" | "product" | "graph" | "secrets" | "tasks" | "events" | "settings" | "scope";
/** The page being shown. `scope` pages list what belongs to one notebook (`book`) or tag. */
export type Route = { page: Page; kind?: "book" | "tag"; id?: string };

export type ItemKind = "task" | "event" | "note";
/** The task, event or note open in the right-hand panel. */
export type OpenItem = { kind: ItemKind; id: string };

export type TaskStatus = "todo" | "doing" | "waiting" | "done";
