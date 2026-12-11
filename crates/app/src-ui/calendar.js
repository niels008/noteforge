// Calendar page, modelled on Google Calendar: day / 3 days / week time grids over a full 24 hours and a
// month grid. Drag on empty time to create an event, drag an event to move it, drag its bottom edge to
// resize it. Events are tinted blocks sized by duration; timed tasks are neutral cards; untimed items sit
// in the all-day strip.

import { addDays, dayLabel, fromMinutes, monthGrid, monthTitle, shortDate, startOfWeek, timeLabel, toMinutes, weekdayShort } from "./dates.js";
import { DAY_MIN, clickRange, dragRange, moveRange, resizeEnd, shownEnd } from "./calmath.js";
import { isoWeek, layoutDay } from "./layout.js";
import { openItem } from "./nav.js";
import { S, eventsOn, reload, tasksOn } from "./store.js";
import { checkbox, pageHeader, roundButton } from "./tasks.js";
import { call, h, toast } from "./ui.js";

const PX = 56; // pixels per hour
const LAST_MIN = DAY_MIN - 1; // 23:59 is the latest time an event can end
const cal = { view: localStorage.getItem("nf.calView") || "week", anchor: null };
const VIEWS = [["day", "Day"], ["3days", "3 days"], ["week", "Week"], ["month", "Month"]];

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const hhmm = (m) => fromMinutes(clamp(m, 0, LAST_MIN));
const px = (minutes) => minutes * (PX / 60);

const visibleDays = () => {
  const a = cal.anchor;
  if (cal.view === "day") return [a];
  if (cal.view === "3days") return [0, 1, 2].map((i) => addDays(a, i));
  return Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(a), i));
};

function step(dir) {
  const a = cal.anchor;
  if (cal.view === "month") {
    const d = new Date(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1 + dir, 1);
    cal.anchor = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  } else cal.anchor = addDays(a, dir * (cal.view === "day" ? 1 : cal.view === "3days" ? 3 : 7));
  reload("page");
}

function setView(v) {
  cal.view = v;
  localStorage.setItem("nf.calView", v);
  reload("page");
}

function titleFor() {
  if (cal.view === "month") return [monthTitle(Number(cal.anchor.slice(0, 4)), Number(cal.anchor.slice(5, 7)) - 1), null];
  const days = visibleDays();
  const first = days[0], last = days.at(-1);
  const sub = `${first.slice(0, 4)}, Week ${isoWeek(first)}`;
  if (first === last) return [shortDate(first), sub];
  const sameMonth = first.slice(5, 7) === last.slice(5, 7);
  return [`${monthWord(first)} ${Number(first.slice(8))} – ${sameMonth ? "" : monthWord(last) + " "}${Number(last.slice(8))}`, sub];
}
const monthWord = (d) => new Date(d + "T00:00").toLocaleString("en", { month: "short" });

function viewSelect() {
  return h("select", { class: "pill-select", "aria-label": "Calendar view", onchange: (e) => setView(e.target.value) },
    VIEWS.map(([v, label]) => h("option", { value: v, selected: v === cal.view }, label)));
}

// ---- saving ---------------------------------------------------------------------------------------

const inputOf = (e, patch) => ({ title: e.title, notes: e.notes, date: e.date, start: e.start, end: e.end, book: e.book, tags: e.tags, ...patch });

async function saveEvent(e, patch) {
  try {
    await call("update_event", { id: e.id, input: inputOf(e, patch) });
  } catch (err) {
    toast(String(err), true);
  }
  await reload("page");
}

// ---- quick create (the small box Google Calendar shows when you click or drag on the grid) ---------------

let openQuick = null;
function closeQuick() { openQuick?.(); openQuick = null; }

// `anchor` is the element or rectangle the box points at; `start`/`end` are minutes, or null for all-day.
function quickCreate({ date, start, end, anchor }) {
  closeQuick();
  const title = h("input", { class: "qc-title", placeholder: "Add title", "aria-label": "Title", autocomplete: "off", maxLength: 200 });
  const dateIn = h("input", { type: "date", "aria-label": "Date", value: date });
  const allDay = h("input", { type: "checkbox", "aria-label": "All day", checked: start === null });
  const startIn = h("input", { type: "time", step: 900, "aria-label": "Start", value: start === null ? "09:00" : fromMinutes(start) });
  const endIn = h("input", { type: "time", step: 900, "aria-label": "End", value: end === null ? "10:00" : fromMinutes(Math.min(end, LAST_MIN)) });
  const times = h("span", { class: "qc-times" }, startIn, "–", endIn);
  const paint = () => { times.hidden = allDay.checked; };
  allDay.addEventListener("change", paint);
  paint();

  const build = () => {
    const day = dateIn.value || date;
    const timed = !allDay.checked && startIn.value;
    let s = timed ? toMinutes(startIn.value) : null;
    let e = timed ? toMinutes(endIn.value || startIn.value) : null;
    if (timed && e <= s) e = Math.min(s + 60, LAST_MIN); // an end at or before the start becomes one hour
    return { title: title.value.trim() || "(No title)", notes: "", date: day, start: timed ? hhmm(s) : null, end: timed ? hhmm(e) : null, book: null, tags: [] };
  };
  const save = async (andOpen) => {
    const input = build();
    closeQuick();
    try {
      const id = await call("create_event", { input });
      await reload();
      if (andOpen) openItem("event", id);
    } catch (err) {
      toast(String(err), true);
      await reload("page");
    }
  };

  const box = h("div", { class: "quick-create", role: "dialog", "aria-label": "New event",
    onkeydown: (ev) => {
      if (ev.key === "Escape") { ev.stopPropagation(); closeQuick(); }
      else if (ev.key === "Enter" && ev.target.tagName !== "BUTTON") { ev.preventDefault(); save(false); }
    } },
  title, h("div", { class: "qc-row" }, dateIn, h("label", { class: "qc-allday" }, allDay, "All day")), times,
  h("div", { class: "qc-actions" }, h("button", { class: "pill-btn", onclick: () => save(true) }, "More options"), h("button", { class: "pill-btn solid", onclick: () => save(false) }, "Save")));
  document.body.append(box);

  // Next to the clicked spot, kept inside the window.
  const r = anchor.getBoundingClientRect ? anchor.getBoundingClientRect() : anchor;
  const w = box.offsetWidth, hgt = box.offsetHeight;
  const left = r.right + 10 + w < window.innerWidth ? r.right + 10 : Math.max(10, r.left - w - 10);
  box.style.left = `${clamp(left, 10, window.innerWidth - w - 10)}px`;
  box.style.top = `${clamp(r.top, 10, window.innerHeight - hgt - 10)}px`;
  title.focus();

  const outside = (ev) => { if (!box.contains(ev.target)) closeQuick(); };
  setTimeout(() => document.addEventListener("pointerdown", outside, true), 0);
  openQuick = () => {
    document.removeEventListener("pointerdown", outside, true);
    box.remove();
    document.querySelectorAll(".blk.ghost").forEach((g) => g.remove());
  };
}

// ---- time grid -----------------------------------------------------------------------------------

const minutesAt = (col, clientY) => (clientY - col.getBoundingClientRect().top) / PX * 60;

// The day column nearest to a horizontal position (so dragging past the edge sticks to the last column).
function colNear(x) {
  const cols = [...document.querySelectorAll(".day-col")];
  if (!cols.length) return null;
  let best = cols[0], dist = Infinity;
  for (const c of cols) {
    const r = c.getBoundingClientRect();
    const d = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    if (d < dist) { best = c; dist = d; }
  }
  return best;
}

// Press on empty time and drag down (or up) to choose the range. A plain click picks one hour.
function startCreate(ev, col) {
  if (ev.button !== 0 || ev.target !== col) return;
  closeQuick();
  const date = col.dataset.date;
  const origin = minutesAt(col, ev.clientY);
  const ghost = h("div", { class: "blk ghost" });
  col.append(ghost);
  let { from, to } = clickRange(origin);
  let moved = false;
  const draw = () => {
    ghost.style.top = `${px(from)}px`;
    ghost.style.height = `${px(to - from)}px`;
    ghost.textContent = `${timeLabel(hhmm(from))} – ${timeLabel(hhmm(to))}`;
  };
  draw();
  const move = (e) => {
    if (!moved && Math.abs(e.clientY - ev.clientY) < 5) return;
    moved = true;
    const m = minutesAt(col, e.clientY);
    ({ from, to } = dragRange(origin, m));
    draw();
  };
  const up = () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", up);
    quickCreate({ date, start: from, end: to, anchor: ghost });
  };
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", up);
  ev.preventDefault();
}

// Press an event: a click opens it, a drag moves it (to another day or time), and the bottom edge resizes.
function startDrag(ev, e, el, mode) {
  if (ev.button !== 0) return;
  ev.stopPropagation();
  const hasEnd = Boolean(e.end);
  const s0 = toMinutes(e.start);
  const e0 = shownEnd(s0, hasEnd ? toMinutes(e.end) : null);
  let start = s0, end = e0, date = e.date, dragging = false;
  const home = el.parentElement;
  const label = el.querySelector(".b-time");
  const paint = () => {
    el.style.top = `${px(start)}px`;
    el.style.height = `${Math.max(26, px(end - start) - 2)}px`;
    if (label) label.textContent = `${timeLabel(hhmm(start))}–${timeLabel(hhmm(end))}`;
  };
  const move = (m) => {
    if (!dragging && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < 5) return;
    if (!dragging) {
      dragging = true;
      el.classList.add("dragging");
      Object.assign(el.style, { left: "2px", width: "calc(100% - 4px)", zIndex: 5 });
    }
    const delta = (m.clientY - ev.clientY) / PX * 60;
    if (mode === "resize") {
      end = resizeEnd(s0, e0, delta);
    } else {
      ({ start, end } = moveRange(s0, e0, delta));
      const col = colNear(m.clientX);
      if (col && col.dataset.date !== date) { date = col.dataset.date; col.append(el); }
    }
    paint();
  };
  const finish = async (m, cancelled) => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", cancel);
    if (!dragging) { if (!cancelled) openItem("event", e.id); return; }
    el.classList.remove("dragging");
    if (cancelled || (date === e.date && start === s0 && end === e0)) { home?.append(el); await reload("page"); return; }
    await saveEvent(e, { date, start: hhmm(start), end: hasEnd || mode === "resize" || end !== start + 30 ? hhmm(end) : null });
  };
  const up = (m) => finish(m, false);
  const cancel = (m) => finish(m, true);
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", cancel);
  ev.preventDefault();
}

function block(en, style) {
  if (en.kind === "event") {
    const e = en.e;
    const el = h("div", { class: "blk event", style, tabIndex: 0, role: "button", dataset: { id: e.id }, onkeydown: (ev) => { if (ev.key === "Enter") openItem("event", e.id); } },
      h("span", { class: "dot-red" }), h("div", { class: "b-title" }, e.title || "Untitled"), h("div", { class: "b-time" }, `${timeLabel(e.start)}${e.end ? "–" + timeLabel(e.end) : ""}`),
      h("div", { class: "resize-handle", title: "Drag to change the end time", onpointerdown: (ev) => startDrag(ev, e, el, "resize") }));
    el.addEventListener("pointerdown", (ev) => { if (!ev.target.closest(".resize-handle")) startDrag(ev, e, el, "move"); });
    return el;
  }
  const t = en.t;
  return h("div", { class: "blk task", style, tabIndex: 0, role: "button", dataset: { id: t.id }, onclick: (ev) => { ev.stopPropagation(); openItem("task", t.id); },
    onpointerdown: (ev) => ev.stopPropagation(), onkeydown: (ev) => { if (ev.key === "Enter") openItem("task", t.id); } },
  checkbox(t), h("div", { class: "b-title" }, t.title || "Untitled"), h("div", { class: "b-time" }, timeLabel(t.time)));
}

function timeGrid() {
  const days = visibleDays();
  const gutter = h("div", { class: "gutter" }, Array.from({ length: 23 }, (_, i) =>
    h("div", { class: "hour-label", style: `top:${(i + 1) * PX}px` }, `${String(i + 1).padStart(2, "0")}:00`)));
  const heads = h("div", { class: "grid-head", style: `--cols:${days.length}` }, h("div", { class: "gutter-pad" }, ""), days.map((d) =>
    h("button", { class: "col-head" + (d === S.today ? " today" : ""), onclick: () => { cal.anchor = d; cal.view = "day"; reload("page"); } },
      h("b", {}, d === S.today ? "Today" : weekdayShort(d)), h("span", {}, Number(d.slice(8))))));
  const allDay = h("div", { class: "allday", style: `--cols:${days.length}` }, h("div", { class: "gutter-pad small" }, "All-day"), days.map((d) =>
    h("div", { class: "allday-cell", onclick: (ev) => { if (ev.target === ev.currentTarget) quickCreate({ date: d, start: null, end: null, anchor: ev.currentTarget }); } },
      eventsOn(d).filter((e) => !e.start).map((e) => h("div", { class: "pill event", tabIndex: 0, role: "button", onclick: () => openItem("event", e.id) }, e.title || "Untitled")),
      tasksOn(d).filter((t) => !t.time).map((t) => h("div", { class: "pill task" + (t.status === "done" ? " is-done" : ""), tabIndex: 0, role: "button", onclick: () => openItem("task", t.id) }, t.title || "Untitled")))));
  const cols = days.map((d) => {
    const items = [
      ...eventsOn(d).filter((e) => e.start).map((e) => ({ kind: "event", e, id: e.id, start: toMinutes(e.start), end: Math.max(toMinutes(e.end ?? e.start), toMinutes(e.start) + 30) })),
      ...tasksOn(d).filter((t) => t.time).map((t) => ({ kind: "task", t, id: t.id, start: toMinutes(t.time), end: toMinutes(t.time) + 45 })),
    ];
    const col = h("div", { class: "day-col" + (d === S.today ? " today" : ""), dataset: { date: d }, onpointerdown: (ev) => startCreate(ev, col) },
      layoutDay(items).map((it) => {
        const width = 100 / it.lanes;
        return block(it, `top:${px(it.start)}px;height:${Math.max(26, px(it.end - it.start) - 2)}px;left:calc(${it.lane * width}% + 2px);width:calc(${width}% - 4px)`);
      }));
    return col;
  });
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const showNow = days.includes(S.today);
  const body = h("div", { class: "grid-body", style: `--cols:${days.length};--px:${PX}px;height:${24 * PX}px` }, gutter, cols,
    showNow && h("div", { class: "now-line", style: `top:${px(nowMin)}px` }, h("span", {}, `${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`)));
  const scroller = h("div", { class: "grid-scroll" }, body);
  // Applied by the shell right after the page is attached (see renderPage), so it never depends on
  // animation frames, which a hidden window may skip. Opens an hour above now, or at 7:00 on other weeks.
  scroller.dataset.scrollTo = String(Math.max(0, px((showNow ? nowMin : 7 * 60) - 60)));
  return [heads, allDay, scroller];
}

// ---- month ----------------------------------------------------------------------------------------

// Drag an event onto another day to move it there (its time of day stays the same).
function startMonthDrag(ev, e, el) {
  if (ev.button !== 0) return;
  ev.stopPropagation();
  let dragging = false, target = null;
  const move = (m) => {
    if (!dragging && Math.hypot(m.clientX - ev.clientX, m.clientY - ev.clientY) < 5) return;
    dragging = true;
    el.classList.add("dragging");
    const cell = document.elementsFromPoint(m.clientX, m.clientY).find((n) => n.classList?.contains("month-cell"));
    if (cell !== target) {
      target?.classList.remove("drop-target");
      target = cell ?? null;
      target?.classList.add("drop-target");
    }
  };
  const done = async (cancelled) => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", cancel);
    target?.classList.remove("drop-target");
    el.classList.remove("dragging");
    if (!dragging) { if (!cancelled) openItem("event", e.id); return; }
    const date = target?.dataset.date;
    if (!cancelled && date && date !== e.date) await saveEvent(e, { date });
  };
  const up = () => done(false);
  const cancel = () => done(true);
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", cancel);
  ev.preventDefault();
}

function monthView() {
  const year = Number(cal.anchor.slice(0, 4)), month = Number(cal.anchor.slice(5, 7)) - 1;
  const weeks = monthGrid(year, month);
  const head = h("div", { class: "month-head" }, weeks[0].map((d) => h("div", {}, weekdayShort(d))));
  const rows = weeks.map((w) => h("div", { class: "month-row" }, w.map((d) => {
    const entries = [...eventsOn(d).map((e) => ({ kind: "event", e })), ...tasksOn(d).map((t) => ({ kind: "task", t }))];
    return h("div", { class: "month-cell" + (d === S.today ? " today" : "") + (Number(d.slice(5, 7)) - 1 !== month ? " other" : ""), dataset: { date: d },
      onclick: (ev) => { if (ev.target.closest(".mini, .more, .month-num")) return; quickCreate({ date: d, start: null, end: null, anchor: ev.currentTarget }); } },
    h("button", { class: "month-num", title: `Open ${shortDate(d)}`, onclick: (ev) => { ev.stopPropagation(); cal.anchor = d; cal.view = "day"; reload("page"); } }, Number(d.slice(8))),
    entries.slice(0, 3).map((en) => {
      if (en.kind === "task") {
        return h("div", { class: "mini task" + (en.t.status === "done" ? " is-done" : ""), tabIndex: 0, role: "button", onclick: () => openItem("task", en.t.id) }, en.t.title || "Untitled");
      }
      const el = h("div", { class: "mini event", tabIndex: 0, role: "button", onpointerdown: (ev) => startMonthDrag(ev, en.e, el),
        onkeydown: (ev) => { if (ev.key === "Enter") openItem("event", en.e.id); } }, (en.e.start ? timeLabel(en.e.start) + " " : "") + (en.e.title || "Untitled"));
      return el;
    }),
    entries.length > 3 && h("button", { class: "muted more", onclick: (ev) => { ev.stopPropagation(); cal.anchor = d; cal.view = "day"; reload("page"); } }, `${entries.length - 3} more`));
  })));
  return [head, h("div", { class: "month-body" }, rows)];
}

// ---- page and keyboard ------------------------------------------------------------------------------

export function calendarPage() {
  if (!cal.anchor) cal.anchor = S.today;
  const [title, sub] = titleFor();
  return [
    pageHeader(title, sub, roundButton("Today", "Go to today (T)", () => { cal.anchor = S.today; reload("page"); }),
      roundButton("‹", "Previous (K)", () => step(-1)), roundButton("›", "Next (J)", () => step(1)), viewSelect()),
    ...(cal.view === "month" ? monthView() : timeGrid()),
  ];
}

// Google Calendar's single-key shortcuts. Returns true when the key was used.
export function calendarKey(e) {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const k = e.key.toLowerCase();
  const views = { d: "day", "1": "day", w: "week", "7": "week", m: "month", "3": "3days" };
  if (views[k]) setView(views[k]);
  else if (k === "t") { cal.anchor = S.today; reload("page"); }
  else if (k === "j" || k === "n" || k === "arrowright") step(1);
  else if (k === "k" || k === "p" || k === "arrowleft") step(-1);
  else if (k === "c") {
    const now = new Date();
    const m = Math.min(Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30, DAY_MIN - 60);
    quickCreate({ date: S.today, start: m, end: m + 60, anchor: { left: window.innerWidth / 2 - 150, right: window.innerWidth / 2 + 150, top: 160 } });
  } else return false;
  return true;
}

export { dayLabel };
