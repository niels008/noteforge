// Tasks: rows, the Today / Upcoming / Tasks pages, the inbox panel and the task detail panel.

import { dayLabel, diffDays, isOverdue, shortDate, timeLabel, timeLeft, toMinutes } from "./dates";
import { icon } from "./icons";
import { openItem } from "./nav";
import { parse } from "./quickadd";
import { S, eventsOn, reload, subtasksOf, tasksOn } from "./store";
import type { Props } from "./ui";
import type { EventView, TagView, TaskInput, TaskView } from "./api";
import type { TaskStatus } from "./types";
import { call, h, tagChip } from "./ui";

// Resolves ids to the tags that still exist.
const tagsOf = (ids: string[]): TagView[] => ids.map((id) => S.tagById.get(id)).filter((tg): tg is TagView => tg !== undefined);

// ---- saving -------------------------------------------------------------------------------------

export const inputFrom = (t: TaskView, over: Partial<TaskInput> = {}): TaskInput => ({
  title: t.title, notes: t.notes, status: t.status, priority: t.priority, due: t.due, time: t.time,
  parent: t.parent, book: t.book, tags: t.tags, ...over,
});

export async function saveTask(t: TaskView, patch: Partial<TaskInput>, from = ""): Promise<void> {
  await call("update_task", { id: t.id, input: inputFrom(t, patch) });
  await reload(from);
}

// Creates a task from typed text ("call Anna friday 16:00 #work !high"). Unknown #tags are created.
export async function createTaskFromText(text: string, extra: Partial<TaskInput> = {}): Promise<string | null> {
  const p = parse(text, S.today);
  if (!p.title) return null;
  const tags: string[] = [];
  for (const name of p.tags) tags.push(await call("create_tag", { name }));
  const id = await call("create_task", {
    input: { title: p.title, notes: "", status: "todo", priority: p.priority, due: p.date, time: p.date ? p.time : null, parent: null, book: null, tags, ...extra },
  });
  await reload();
  return id;
}

// ---- rows ---------------------------------------------------------------------------------------

const STATUS_TEXT: Record<TaskStatus, string> = { todo: "to do", doing: "in progress", waiting: "waiting", done: "done" };
const isStatus = (s: string): s is TaskStatus => s in STATUS_TEXT;

export function checkbox(t: TaskView): HTMLButtonElement {
  const done = t.status === "done";
  const prio = ["", "low priority", "medium priority", "high priority"][t.priority] || "";
  const state = isStatus(t.status) ? STATUS_TEXT[t.status] : t.status;
  return h("button", {
    class: `check p${t.priority} ${t.status}`,
    role: "checkbox",
    title: [done ? "Mark as not done" : "Mark as done", prio, state].filter(Boolean).join(" · "),
    "aria-label": t.title || "Untitled task",
    "aria-description": [prio, state].filter(Boolean).join(", "),
    "aria-checked": String(done),
    onclick: (e) => { e.stopPropagation(); saveTask(t, { status: done ? "todo" : "done" }); },
  }, done ? "✓" : "");
}

function dateTimeSpans(t: TaskView, showDate: boolean): HTMLElement[] {
  const late = t.status !== "done" && isOverdue(t.due, t.time);
  const out: HTMLElement[] = [];
  if (showDate && t.due) out.push(h("span", { class: "muted" }, shortDate(t.due)));
  if (t.time) out.push(h("span", { class: late ? "time late" : "time" }, timeLabel(t.time)));
  return out;
}

export function taskRow(t: TaskView, { showDate = false, compact = false }: RowOpts = {}): HTMLElement {
  const subs = subtasksOf(t.id);
  const left = t.status !== "done" ? timeLeft(t.due, t.time) : null;
  const tags = tagsOf(t.tags);
  const book = t.book ? S.bookById.get(t.book) : null;
  const meta = [
    ...dateTimeSpans(t, showDate),
    ...tags.slice(0, 3).map((tg) => tagChip(tg)),
    book && h("span", { class: "chip" }, icon("folder"), book.name),
    left && h("span", { class: "chip" }, left),
    subs.length > 0 && h("span", { class: "chip" }, `${subs.filter((s) => s.status === "done").length}/${subs.length}`),
  ].filter(Boolean);
  return h("div", {
    class: `item task${t.status === "done" ? " is-done" : ""}${compact ? " compact" : ""}`,
    tabIndex: 0, draggable: true, dataset: { id: t.id },
    onclick: () => openItem("task", t.id),
    onkeydown: (e) => { if (e.key === "Enter" && e.target === e.currentTarget) openItem("task", t.id); },
    ondragstart: (e) => { if (!e.dataTransfer) return; e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; },
  }, checkbox(t), h("div", { class: "body" }, h("div", { class: "title" }, t.title || "Untitled"), meta.length > 0 && h("div", { class: "meta" }, meta)));
}

export function eventRow(e: EventView, { showDate = false, compact = false }: RowOpts = {}): HTMLElement {
  const tags = tagsOf(e.tags);
  const when = [showDate && shortDate(e.date), e.start ? timeLabel(e.start) + (e.end ? "–" + timeLabel(e.end) : "") : "All day"].filter(Boolean).join(" ");
  return h("div", {
    class: `item event${compact ? " compact" : ""}`, tabIndex: 0, role: "button", dataset: { id: e.id },
    onclick: () => openItem("event", e.id),
    onkeydown: (ev) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) openItem("event", e.id); },
  }, h("span", { class: "dot-red" }), h("div", { class: "body" }, h("div", { class: "title" }, e.title || "Untitled"),
    h("div", { class: "meta" }, h("span", { class: "muted" }, when), tags.slice(0, 3).map((tg) => tagChip(tg)))));
}

const byTime = (a: { time?: string | null; start?: string | null }, b: { time?: string | null; start?: string | null }) => (a.time ?? a.start ?? "99:99").localeCompare(b.time ?? b.start ?? "99:99");

export interface RowOpts { showDate?: boolean; compact?: boolean }
export type DayEntry = { kind: "task"; t: TaskView; key: TaskView } | { kind: "event"; e: EventView; key: EventView };

// Everything planned for one day, tasks and events together, in time order, untimed last.
export function dayEntries(date: string): DayEntry[] {
  const all: DayEntry[] = [
    ...tasksOn(date).map((t): DayEntry => ({ kind: "task", t, key: t })),
    ...eventsOn(date).map((e): DayEntry => ({ kind: "event", e, key: e })),
  ];
  return all.sort((a, b) => byTime(a.key, b.key));
}

// ---- page header --------------------------------------------------------------------------------

export function pageHeader(title: string, sub: string | null | undefined, ...controls: Node[]): HTMLElement {
  return h("header", { class: "page-head" }, h("div", {}, h("h1", {}, title), sub && h("div", { class: "sub" }, sub)), h("div", { class: "controls" }, controls));
}

export function roundButton(label: string, title: string, onclick: (e: MouseEvent) => void, extra: Props = {}): HTMLButtonElement {
  return h("button", { class: "pill-btn", title, "aria-label": title, onclick, ...extra }, label);
}

// ---- Tasks page: grouped list or board ----------------------------------------------------------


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

export function taskList(tasks: TaskView[], emptyText = "No tasks yet."): HTMLElement {
  const groups = taskGroups(tasks);
  if (!groups.length) return h("div", { class: "empty-note" }, emptyText);
  return h("div", { class: "agenda" }, groups.map((g) => h("section", { class: "day-group" },
    h("div", { class: "day-label" }, h("div", { class: "big" }, g.label), h("div", { class: "muted" }, `${g.tasks.length} task${g.tasks.length === 1 ? "" : "s"}`)),
    h("div", { class: "cards" }, [...g.tasks].sort(byTime).map((t) => taskRow(t, { showDate: g.label === "Overdue" }))))));
}

export { diffDays, toMinutes };
