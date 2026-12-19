// Task data helpers: saving a task, creating one from typed text, the day's entries and the Tasks list groups.
// (The pages and rows themselves are React: TaskPages.tsx and components/task-row.tsx.)

import { dayLabel } from "./dates";
import { parse } from "./quickadd";
import { S, eventsOn, productFiling, reload, tasksOn } from "./store";
import type { EventView, TaskInput, TaskView } from "./api";
import { celebrate } from "./motion";
import { call, toast } from "./ui";

// ---- saving -------------------------------------------------------------------------------------

export const inputFrom = (t: TaskView, over: Partial<TaskInput> = {}): TaskInput => ({
  title: t.title, notes: t.notes, status: t.status, priority: t.priority, due: t.due, time: t.time,
  parent: t.parent, book: t.book, tags: t.tags, ...over,
});

export async function saveTask(t: TaskView, patch: Partial<TaskInput>, from = ""): Promise<void> {
  if (t.readonly) { toast("This task comes from Jira: change it there", true); return; }
  await call("update_task", { id: t.id, input: inputFrom(t, patch) });
  await reload(from);
  if (patch.status === "done" && t.status !== "done") setTimeout(() => celebrate(t.id), 240); // after the card has glided to its new place
}

// Creates a task from typed text ("call Anna friday 16:00 #work !high"). Unknown #tags are created.
export async function createTaskFromText(text: string, extra: Partial<TaskInput> = {}): Promise<string | null> {
  const p = parse(text, S.today);
  if (!p.title) return null;
  const tags: string[] = [];
  for (const name of p.tags) tags.push(await call("create_tag", { name }));
  const filing = productFiling(); // filed in the active product, if any
  if (filing.tag && !tags.includes(filing.tag)) tags.push(filing.tag);
  const id = await call("create_task", {
    input: { title: p.title, notes: "", status: "todo", priority: p.priority, due: p.date, time: p.date ? p.time : null, parent: null, book: filing.book, tags, ...extra },
  });
  await reload();
  return id;
}

const byTime = (a: { time?: string | null; start?: string | null }, b: { time?: string | null; start?: string | null }) => (a.time ?? a.start ?? "99:99").localeCompare(b.time ?? b.start ?? "99:99");

export type DayEntry = { kind: "task"; t: TaskView; key: TaskView } | { kind: "event"; e: EventView; key: EventView };

// Everything planned for one day, tasks and events together, in time order, untimed last.
export function dayEntries(date: string): DayEntry[] {
  const all: DayEntry[] = [
    ...tasksOn(date).map((t): DayEntry => ({ kind: "task", t, key: t })),
    ...eventsOn(date).map((e): DayEntry => ({ kind: "event", e, key: e })),
  ];
  return all.sort((a, b) => byTime(a.key, b.key));
}

// ---- grouping for the Tasks list ----------------------------------------------------------------


export interface TaskGroup { label: string; date?: string; tasks: TaskView[] }

export function taskGroups(tasks: TaskView[]): TaskGroup[] {
  const today = S.today;
  const top = tasks.filter((t) => !t.parent);
  const open = top.filter((t) => t.status !== "done");
  const groups: TaskGroup[] = [];
  const inbox = open.filter((t) => !t.due);
  if (inbox.length) groups.push({ label: "Inbox", tasks: inbox });
  const overdue = open.filter((t) => t.due && t.due < today);
  if (overdue.length) groups.push({ label: "Overdue", tasks: overdue });
  const dates = [...new Set(open.flatMap((t) => (t.due && t.due >= today ? [t.due] : [])))].sort();
  for (const d of dates) groups.push({ label: dayLabel(d, today), date: d, tasks: open.filter((t) => t.due === d) });
  const done = top.filter((t) => t.status === "done");
  if (done.length) groups.push({ label: "Done", tasks: done });
  return groups;
}
