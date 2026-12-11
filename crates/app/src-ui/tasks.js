// Tasks: rows, the Today / Upcoming / Tasks pages, the inbox panel and the task detail panel.

import { addDays, dayLabel, diffDays, isOverdue, shortDate, timeLabel, timeLeft, toMinutes } from "./dates.js";
import { icon } from "./icons.js";
import { closeItem, openItem } from "./nav.js";
import { parse } from "./quickadd.js";
import { addLink, removeLink } from "./tasklinks.js";
import { S, eventsOn, reload, subtasksOf, tasksOn } from "./store.js";
import { ask, call, h, tagChip } from "./ui.js";

// ---- saving -------------------------------------------------------------------------------------

export const inputFrom = (t, over = {}) => ({
  title: t.title, notes: t.notes, status: t.status, priority: t.priority, due: t.due, time: t.time,
  parent: t.parent, book: t.book, tags: t.tags, ...over,
});

export async function saveTask(t, patch, from = "") {
  await call("update_task", { id: t.id, input: inputFrom(t, patch) });
  await reload(from);
}

// Creates a task from typed text ("call Anna friday 16:00 #work !high"). Unknown #tags are created.
export async function createTaskFromText(text, extra = {}) {
  const p = parse(text, S.today);
  if (!p.title) return null;
  const tags = [];
  for (const name of p.tags) tags.push(await call("create_tag", { name }));
  const id = await call("create_task", {
    input: { title: p.title, notes: "", status: "todo", priority: p.priority, due: p.date, time: p.date ? p.time : null, parent: null, book: null, tags, ...extra },
  });
  await reload();
  return id;
}

// ---- rows ---------------------------------------------------------------------------------------

export function checkbox(t) {
  const done = t.status === "done";
  const prio = ["", "low priority", "medium priority", "high priority"][t.priority] || "";
  const state = { todo: "to do", doing: "in progress", waiting: "waiting", done: "done" }[t.status] || t.status;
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

function dateTimeSpans(t, showDate) {
  const late = t.status !== "done" && isOverdue(t.due, t.time);
  const out = [];
  if (showDate && t.due) out.push(h("span", { class: "muted" }, shortDate(t.due)));
  if (t.time) out.push(h("span", { class: late ? "time late" : "time" }, timeLabel(t.time)));
  return out;
}

export function taskRow(t, { showDate = false, compact = false } = {}) {
  const subs = subtasksOf(t.id);
  const left = t.status !== "done" ? timeLeft(t.due, t.time) : null;
  const tags = t.tags.map((id) => S.tagById.get(id)).filter(Boolean);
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
    ondragstart: (e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; },
  }, checkbox(t), h("div", { class: "body" }, h("div", { class: "title" }, t.title || "Untitled"), meta.length > 0 && h("div", { class: "meta" }, meta)));
}

export function eventRow(e, { showDate = false, compact = false } = {}) {
  const tags = e.tags.map((id) => S.tagById.get(id)).filter(Boolean);
  const when = [showDate && shortDate(e.date), e.start ? timeLabel(e.start) + (e.end ? "–" + timeLabel(e.end) : "") : "All day"].filter(Boolean).join(" ");
  return h("div", {
    class: `item event${compact ? " compact" : ""}`, tabIndex: 0, role: "button", dataset: { id: e.id },
    onclick: () => openItem("event", e.id),
    onkeydown: (ev) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) openItem("event", e.id); },
  }, h("span", { class: "dot-red" }), h("div", { class: "body" }, h("div", { class: "title" }, e.title || "Untitled"),
    h("div", { class: "meta" }, h("span", { class: "muted" }, when), tags.slice(0, 3).map((tg) => tagChip(tg)))));
}

const byTime = (a, b) => (a.time ?? a.start ?? "99:99").localeCompare(b.time ?? b.start ?? "99:99");

// Everything planned for one day, tasks and events together, in time order, untimed last.
export function dayEntries(date) {
  return [...tasksOn(date).map((t) => ({ kind: "task", t, key: t })), ...eventsOn(date).map((e) => ({ kind: "event", e, key: e }))]
    .sort((a, b) => byTime(a.key, b.key));
}
const entryRow = (en, opts) => (en.kind === "task" ? taskRow(en.t, opts) : eventRow(en.e, opts));

// ---- page header --------------------------------------------------------------------------------

export function pageHeader(title, sub, ...controls) {
  return h("header", { class: "page-head" }, h("div", {}, h("h1", {}, title), sub && h("div", { class: "sub" }, sub)), h("div", { class: "controls" }, controls));
}

export function roundButton(label, title, onclick, extra = {}) {
  return h("button", { class: "pill-btn", title, "aria-label": title, onclick, ...extra }, label);
}

// ---- Today --------------------------------------------------------------------------------------

let todayDay = null;
export function todayPage() {
  const today = S.today;
  if (!todayDay) todayDay = today;
  const day = todayDay;
  const stripStart = day < today ? day : today;
  const isToday = day === today;
  const overdue = isToday ? S.tasks.filter((t) => !t.parent && t.status !== "done" && t.due && t.due < today) : [];
  const entries = dayEntries(day);
  const events = entries.filter((e) => e.kind === "event").length;
  const open = entries.filter((e) => e.kind === "task" && e.t.status !== "done");
  const important = open.filter((e) => e.t.priority === 3).length + overdue.filter((t) => t.priority === 3).length;
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;

  const strip = h("div", { class: "date-strip", role: "tablist" }, Array.from({ length: 21 }, (_, i) => {
    const d = addDays(stripStart, i);
    return h("button", { class: "day-pill" + (d === day ? " selected" : ""), role: "tab", "aria-selected": String(d === day), onclick: () => { todayDay = d; reload("page"); } },
      h("b", {}, Number(d.slice(8))), h("span", {}, new Date(d + "T00:00").toLocaleString("en", { weekday: "short" })));
  }));

  const summary = h("div", { class: "summary" },
    `${isToday ? greet : dayLabel(day, today)}, you have `,
    h("span", { class: "chip big red" }, plural(events, "event")),
    h("span", { class: "chip big amber" }, `${important} important`),
    " and ",
    h("span", { class: "chip big" }, plural(open.length + overdue.length, "task")));

  const title = isToday ? "Today" : dayLabel(day, today);
  const dateText = new Date(day + "T00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const nodes = [
    pageHeader(title, dateText,
      roundButton("Today", "Go to today", () => { todayDay = today; reload("page"); }),
      roundButton("‹", "Previous day", () => { todayDay = addDays(day, -1); reload("page"); }),
      roundButton("›", "Next day", () => { todayDay = addDays(day, 1); reload("page"); })),
    strip, summary,
  ];
  const list = h("div", { class: "list" });
  if (overdue.length) list.append(h("div", { class: "group-title" }, "Overdue"), ...overdue.map((t) => taskRow(t, { showDate: true })));
  if (overdue.length && entries.length) list.append(h("div", { class: "group-title" }, title));
  list.append(...entries.map((en) => entryRow(en)));
  if (!overdue.length && !entries.length) list.append(h("div", { class: "empty-note" }, "Nothing planned. Use the search bar to add something."));
  nodes.push(list);
  return nodes;
}

// ---- Upcoming (and the Events page: the same list restricted to events) ---------------------------

export function agendaPage(title, sub, { tasks = true, events = true, days = 30, controls = [] } = {}) {
  const today = S.today;
  const body = h("div", { class: "agenda" });
  for (let i = 0; i < days; i++) {
    const d = addDays(today, i);
    const entries = dayEntries(d).filter((e) => (e.kind === "task" ? tasks : events));
    if (!entries.length) continue;
    body.append(h("section", { class: "day-group" },
      h("div", { class: "day-label" }, h("div", { class: "big" + (i === 0 ? " red" : "") }, dayLabel(d, today)), h("div", { class: "muted" }, shortDate(d).slice(5))),
      h("div", { class: "cards" }, entries.map((en) => entryRow(en)))));
  }
  if (!body.children.length) body.append(h("div", { class: "empty-note" }, "Nothing coming up."));
  return [pageHeader(title, sub, ...controls), body];
}

// ---- Tasks page: grouped list or board ----------------------------------------------------------

let tasksView = localStorage.getItem("nf.tasksView") === "board" ? "board" : "list";
const STATUS_COLUMNS = [["todo", "To do"], ["doing", "In progress"], ["waiting", "Waiting"], ["done", "Done"]];

export function taskGroups(tasks) {
  const today = S.today;
  const top = tasks.filter((t) => !t.parent);
  const open = top.filter((t) => t.status !== "done");
  const groups = [];
  const inbox = open.filter((t) => !t.due);
  if (inbox.length) groups.push({ label: "Inbox", tasks: inbox });
  const overdue = open.filter((t) => t.due && t.due < today);
  if (overdue.length) groups.push({ label: "Overdue", tasks: overdue });
  const dates = [...new Set(open.filter((t) => t.due && t.due >= today).map((t) => t.due))].sort();
  for (const d of dates) groups.push({ label: dayLabel(d, today), date: d, tasks: open.filter((t) => t.due === d) });
  const done = top.filter((t) => t.status === "done");
  if (done.length) groups.push({ label: "Done", tasks: done });
  return groups;
}

export function taskList(tasks, emptyText = "No tasks yet.") {
  const groups = taskGroups(tasks);
  if (!groups.length) return h("div", { class: "empty-note" }, emptyText);
  return h("div", { class: "agenda" }, groups.map((g) => h("section", { class: "day-group" },
    h("div", { class: "day-label" }, h("div", { class: "big" }, g.label), h("div", { class: "muted" }, `${g.tasks.length} task${g.tasks.length === 1 ? "" : "s"}`)),
    h("div", { class: "cards" }, [...g.tasks].sort(byTime).map((t) => taskRow(t, { showDate: g.label === "Overdue" }))))));
}

export function taskBoard(tasks) {
  const top = tasks.filter((t) => !t.parent);
  return h("div", { class: "kanban" }, STATUS_COLUMNS.map(([key, label]) => {
    const mine = top.filter((t) => t.status === key).sort(byTime);
    const col = h("div", { class: "col" },
      h("div", { class: "col-head" }, h("b", {}, label), h("span", { class: "muted" }, mine.length),
        h("button", { class: "ghost-btn", title: `New task in ${label}`, "aria-label": `New task in ${label}`, onclick: async () => {
          const title = await ask({ title: `New task in ${label}`, value: "", ok: "Create" });
          if (!title) return;
          const id = await createTaskFromText(title, { status: key });
          if (id) openItem("task", id);
        } }, "+")),
      h("div", { class: "col-cards" }, mine.length ? mine.map((t) => taskRow(t, { showDate: true, compact: true })) : h("div", { class: "empty-note small" }, "Drop tasks here")));
    col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("over"); });
    col.addEventListener("dragleave", (e) => { if (!col.contains(e.relatedTarget)) col.classList.remove("over"); });
    col.addEventListener("drop", async (e) => {
      e.preventDefault();
      col.classList.remove("over");
      const t = S.tasks.find((x) => x.id === e.dataTransfer.getData("text/plain"));
      if (t && t.status !== key) await saveTask(t, { status: key });
    });
    return col;
  }));
}

export function tasksPage() {
  const toggle = h("div", { class: "seg-pill" },
    h("button", { class: tasksView === "list" ? "on" : "", title: "List", "aria-label": "List view", onclick: () => { tasksView = "list"; localStorage.setItem("nf.tasksView", "list"); reload("page"); } }, "☰"),
    h("button", { class: tasksView === "board" ? "on" : "", title: "Board", "aria-label": "Board view", onclick: () => { tasksView = "board"; localStorage.setItem("nf.tasksView", "board"); reload("page"); } }, "▥"));
  return [pageHeader("Tasks", null, toggle), tasksView === "board" ? taskBoard(S.tasks) : taskList(S.tasks)];
}

// ---- right panel: the inbox ---------------------------------------------------------------------

export function inboxPanel() {
  const today = S.today;
  const top = S.tasks.filter((t) => !t.parent && t.status !== "done");
  const overdue = top.filter((t) => t.due && t.due < today);
  const inbox = top.filter((t) => !t.due);
  const input = h("input", { class: "new-task-input", placeholder: "New task", "aria-label": "New task", autocomplete: "off",
    onkeydown: async (e) => {
      if (e.key !== "Enter" || !input.value.trim()) return;
      const text = input.value;
      input.value = "";
      await createTaskFromText(text);
    } });
  const section = (label, rows) => rows.length > 0 && [h("div", { class: "group-title" }, label), ...rows];
  return [
    h("header", { class: "rail-head" }, h("h2", {}, "Inbox")),
    h("div", { class: "quick-new" }, h("span", { class: "check p0 todo", "aria-hidden": "true" }), input),
    h("div", { class: "list" },
      section("Overdue", overdue.map((t) => taskRow(t, { showDate: true, compact: true }))),
      section("Inbox", inbox.map((t) => taskRow(t, { compact: true }))),
      section("Today", dayEntries(today).map((en) => entryRow(en, { compact: true }))),
      !overdue.length && !inbox.length && !dayEntries(today).length && h("div", { class: "empty-note small" }, "All clear.")),
  ];
}

// ---- right panel: task detail ---------------------------------------------------------------------

export function taskDetail(id) {
  const t = S.tasks.find((x) => x.id === id);
  if (!t) return [h("div", { class: "empty-note" }, "This task no longer exists."), ];
  const subs = subtasksOf(t.id);
  const cur = { ...t }; // the form's working copy
  let timer = null;
  const save = (patch, immediate = true) => {
    Object.assign(cur, patch);
    clearTimeout(timer);
    const run = () => saveTask(t, patch.title !== undefined || patch.notes !== undefined ? { title: cur.title, notes: cur.notes } : patch, "detail");
    if (immediate) run(); else timer = setTimeout(run, 400);
  };

  const title = h("input", { class: "detail-title", value: t.title, placeholder: "Task title", "aria-label": "Title", oninput: () => save({ title: title.value }, false) });
  const date = h("input", { type: "date", value: t.due ?? "", "aria-label": "Due date", onchange: () => save({ due: date.value || null, time: date.value ? cur.time : null }) });
  const time = h("input", { type: "time", value: t.time ?? "", disabled: !t.due, "aria-label": "Time", onchange: () => save({ time: time.value || null }) });
  const select = (label, value, options, onchange) => h("label", { class: "field" }, h("span", {}, label),
    h("select", { onchange: (e) => onchange(e.target.value), "aria-label": label }, options.map(([v, text]) => h("option", { value: v, selected: v === value }, text))));
  const tagIds = new Set(t.tags);
  const tagBox = h("div", { class: "chips-edit" },
    t.tags.map((tid) => S.tagById.get(tid)).filter(Boolean).map((tg) => h("span", { class: "chip tag-chip", vars: { "--c": tg.color || "#3b64c9" } }, tg.name,
      h("button", { class: "x", title: `Remove ${tg.name}`, "aria-label": `Remove ${tg.name}`, onclick: () => save({ tags: t.tags.filter((x) => x !== tg.id) }) }, "✕"))),
    h("input", { class: "chip-input", placeholder: "+ tag", "aria-label": "Add tag", list: "tag-options", onkeydown: async (e) => {
      if (e.key !== "Enter" || !e.target.value.trim()) return;
      e.preventDefault();
      const tid = await call("create_tag", { name: e.target.value });
      if (!tagIds.has(tid)) await save({ tags: [...t.tags, tid] });
    } }));
  const notes = h("textarea", { class: "detail-notes", placeholder: "Write a note…", value: t.notes, "aria-label": "Notes", rows: 4, oninput: () => save({ notes: notes.value }, false) });
  // Notes linked from this task: [[Note]] links in the task's notes text, shown as chips you can open or remove.
  const linked = h("div", { class: "linked-notes" });
  const setNotes = (text) => { notes.value = text; save({ notes: text }); paintLinked(); };
  const openLinked = async (l) => {
    if (l.id) { openItem("note", l.id); return; }
    const n = await call("create_note", { book: null, tag: null, status: null }); // a link to a note that does not exist yet creates it
    const id = await call("update_note", { id: n.id, title: l.target, body: "", pinned: false });
    await reload();
    openItem("note", id);
  };
  const linkInput = h("input", { class: "chip-input link-input", placeholder: "+ link a note", "aria-label": "Link a note", list: "note-options", autocomplete: "off", onkeydown: (e) => {
    if (e.key !== "Enter" || !linkInput.value.trim()) return;
    e.preventDefault();
    const typed = linkInput.value.trim();
    const known = noteNames.find((n) => n.title.toLowerCase() === typed.toLowerCase());
    linkInput.value = "";
    setNotes(addLink(cur.notes, known ? known.title : typed));
  } });
  let noteNames = [];
  async function paintLinked() {
    let links = [];
    try { links = await call("links_in", { text: cur.notes }); } catch { /* shown by call() */ }
    linked.replaceChildren(
      ...links.map((l) => h("span", { class: "chip link-chip" + (l.id ? "" : " missing"), title: l.id ? "Open this note" : "This note does not exist yet: click to create it" },
        h("button", { class: "link-open", type: "button", onclick: () => openLinked(l) }, [icon("file-text"), l.title]),
        h("button", { class: "x", type: "button", title: `Unlink ${l.title}`, "aria-label": `Unlink ${l.title}`, onclick: () => setNotes(removeLink(cur.notes, l.target)) }, "✕"))),
      linkInput);
  }
  call("note_names").then((l) => {
    noteNames = l;
    document.getElementById("note-options")?.replaceChildren(...l.slice(0, 200).map((n) => h("option", { value: n.title })));
  }).catch(() => {});
  paintLinked();
  const subInput = h("input", { class: "new-task-input", placeholder: "Add a subtask", "aria-label": "Add subtask", autocomplete: "off", onkeydown: async (e) => {
    if (e.key !== "Enter" || !subInput.value.trim()) return;
    const text = subInput.value.trim();
    subInput.value = "";
    await call("create_task", { input: { title: text, notes: "", status: "todo", priority: 0, due: null, time: null, parent: t.id, book: null, tags: [] } });
    await reload("detail");
    openItem("task", t.id); // no-op route-wise; the panel re-renders below
  } });

  return [
    h("div", { class: "detail-top" }, checkbox(t), h("span", { class: "spacer" }),
      h("button", { class: "round-sm", title: "Close", "aria-label": "Close", onclick: closeItem }, "✕")),
    title,
    h("div", { class: "field-row" }, date, time),
    h("div", { class: "field-row" },
      select("Priority", String(t.priority), [["0", "No priority"], ["1", "Low"], ["2", "Medium"], ["3", "High"]], (v) => save({ priority: Number(v) })),
      select("Status", t.status, [["todo", "To do"], ["doing", "In progress"], ["waiting", "Waiting"], ["done", "Done"]], (v) => save({ status: v }))),
    select("Folder", t.book ?? "", [["", "No folder"], ...S.side.books.map((b) => [b.id, b.name])], (v) => save({ book: v || null })),
    tagBox,
    notes,
    linked,
    h("div", { class: "group-title" }, "Subtasks"),
    h("div", { class: "list" }, subs.map((s) => h("div", { class: "item task compact" + (s.status === "done" ? " is-done" : "") },
      checkbox(s), h("div", { class: "body" }, h("div", { class: "title" }, s.title)),
      h("button", { class: "ghost-btn", title: "Delete subtask", "aria-label": "Delete subtask", onclick: async () => { await call("delete_task", { id: s.id }); await reload(); } }, "✕")))),
    h("div", { class: "quick-new" }, h("span", { class: "check p0 todo", "aria-hidden": "true" }), subInput),
    h("button", { class: "danger-btn", onclick: async () => {
      const ok = await ask({ title: `Delete "${t.title || "Untitled"}"?`, text: subs.length ? "Its subtasks are deleted too." : "", ok: "Delete", danger: true });
      if (!ok) return;
      await call("delete_task", { id: t.id });
      closeItem();
      await reload();
    } }, "Delete task"),
  ];
}

export { diffDays, toMinutes };
