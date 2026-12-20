// Calendar page, modelled on Google Calendar: day / 4 days / work week / week time grids over a full 24 hours and a
// month grid. Drag on empty time to create an event, drag an event to move it, drag its bottom edge to
// resize it. Events are tinted blocks sized by duration; timed tasks are neutral cards; untimed items sit
// in the all-day strip.
//
// Drags keep their working values in React state (not by moving DOM nodes), so the page can re-render at
// any moment without fighting the drag; the dragged block stays where you dropped it until the save is done.

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import type { EventInput, EventView, TaskView } from "./api";
import { DAY_MIN, clickRange, dragRange, moveRange, resizeEnd, shownEnd } from "./calmath";
import { addDays, fromMinutes, monthGrid, monthTitle, shortDate, startOfWeek, timeLabel, toMinutes, weekdayShort } from "./dates";
import { isoWeek, layoutDay } from "./layout";
import { openItem } from "./nav";
import { S, activeProduct, calendarOnlyProduct, eventsOn, productFiling, productOfEvent, reload, setCalendarOnlyProduct, tasksOn } from "./store";
import { Monogram } from "./ProductSwitcher";
import { Switch } from "./components/ui/switch";
import { call, toast } from "./ui";
import { JoinIcon } from "./components/task-row";
import { Button } from "./components/ui/button";
import { DatePicker } from "./components/ui/date-picker";
import { TimePicker } from "./components/ui/time-picker";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { PageHeader } from "./components/ui/page-header";
import { Select } from "./components/ui/select";
import { Checkbox } from "./components/ui/checkbox";
import { Label } from "./components/ui/label";

type CalView = "day" | "4days" | "workweek" | "week" | "month";
type EventBlock = { kind: "event"; e: EventView; id: string; start: number; end: number };
type TaskBlock = { kind: "task"; t: TaskView; id: string; start: number; end: number };
type Block = EventBlock | TaskBlock;
type Rect = Pick<DOMRect, "left" | "right" | "top">;
type TimedEvent = EventView & { start: string };
type TimedTask = TaskView & { time: string };
/** An event being moved or resized; start and end are minutes since midnight. */
interface Drag { id: string; date: string; start: number; end: number }
/** The quick-create box: a day, a range in minutes (null = all day), and where to point at. */
interface Quick { date: string; start: number | null; end: number | null; rect: Rect; ghost?: { date: string; from: number; to: number }; open?: boolean }

const PX = 56; // pixels per hour
const LAST_MIN = DAY_MIN - 1; // 23:59 is the latest time an event can end
const VIEWS: [CalView, string][] = [["day", "Day"], ["week", "Week"], ["month", "Month"], ["4days", "4 days"], ["workweek", "Work week"]];
const isView = (v: string | null): v is CalView => VIEWS.some(([id]) => id === v);
const savedView = localStorage.getItem("nf.calView");
const cal: { view: CalView; anchor: string | null } = { view: isView(savedView) ? savedView : "week", anchor: null };
const anchorDay = (): string => cal.anchor ?? S.today;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const hhmm = (m: number) => fromMinutes(clamp(m, 0, LAST_MIN));
const px = (minutes: number) => minutes * (PX / 60);
const blockHeight = (start: number, end: number) => Math.max(26, px(end - start) - 2);
const label = (e: { start: string | null; end: string | null }) => `${timeLabel(e.start)}${e.end ? "–" + timeLabel(e.end) : ""}`;

const visibleDays = (): string[] => {
  const a = anchorDay();
  if (cal.view === "day") return [a];
  if (cal.view === "4days") return [0, 1, 2, 3].map((i) => addDays(a, i));
  if (cal.view === "workweek") return Array.from({ length: 5 }, (_, i) => addDays(startOfWeek(a), i));
  return Array.from({ length: 7 }, (_, i) => addDays(startOfWeek(a), i));
};

function step(dir: number) {
  const a = anchorDay();
  if (cal.view === "month") {
    const d = new Date(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1 + dir, 1);
    cal.anchor = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`;
  } else cal.anchor = addDays(a, dir * (cal.view === "day" ? 1 : cal.view === "4days" ? 4 : 7));
  void reload("page");
}
function setView(v: CalView) { cal.view = v; localStorage.setItem("nf.calView", v); void reload("page"); }
const showDay = (d: string) => { cal.anchor = d; cal.view = "day"; void reload("page"); };

const monthWord = (d: string) => new Date(d + "T00:00").toLocaleString("en", { month: "short" });
function titleFor(): [string, string | null] {
  if (cal.view === "month") return [monthTitle(Number(anchorDay().slice(0, 4)), Number(anchorDay().slice(5, 7)) - 1), null];
  const days = visibleDays();
  const first = days[0] ?? anchorDay(), last = days[days.length - 1] ?? first;
  const sub = `${first.slice(0, 4)}, Week ${isoWeek(first)}`;
  if (first === last) return [shortDate(first), sub];
  const sameMonth = first.slice(5, 7) === last.slice(5, 7);
  return [`${monthWord(first)} ${Number(first.slice(8))} – ${sameMonth ? "" : monthWord(last) + " "}${Number(last.slice(8))}`, sub];
}

// ---- saving ---------------------------------------------------------------------------------------

const inputOf = (e: EventView, patch: Partial<EventInput>): EventInput => ({ title: e.title, notes: e.notes, date: e.date, start: e.start, end: e.end, book: e.book, tags: e.tags, done: e.done, ...patch });
async function saveEvent(e: EventView, patch: Partial<EventInput>) {
  try { await call("update_event", { id: e.id, input: inputOf(e, patch) }); } catch (err) { toast(String(err), true); }
  await reload("page");
}

// ---- quick create (the small box Google Calendar shows when you click or drag on the grid) ---------------

// The keyboard shortcut "c" lives outside React, so it reaches the open page through this.
let openQuickFromKeyboard: ((q: Quick) => void) | null = null;

function QuickCreate({ q, onClose }: { q: Quick; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [title, setTitle] = useState("");
  const [date, setDate] = useState(q.date);
  const [allDay, setAllDay] = useState(q.start === null);
  const [start, setStart] = useState(q.start === null ? "09:00" : fromMinutes(q.start));
  const [end, setEnd] = useState(q.end === null ? "10:00" : fromMinutes(Math.min(q.end, LAST_MIN)));

  // Next to the clicked spot, kept inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const w = el.offsetWidth, h = el.offsetHeight, r = q.rect;
    const left = r.right + 10 + w < window.innerWidth ? r.right + 10 : Math.max(10, r.left - w - 10);
    el.style.left = `${clamp(left, 10, window.innerWidth - w - 10)}px`;
    el.style.top = `${clamp(r.top, 10, window.innerHeight - h - 10)}px`;
  }, [q]);

  useEffect(() => {
    const outside = (ev: PointerEvent) => { if (!(ev.target instanceof Node && (box.current?.contains(ev.target) || (ev.target instanceof Element && ev.target.closest("[data-keep-open]"))))) onClose(); };
    const t = setTimeout(() => document.addEventListener("pointerdown", outside, true), 0);
    return () => { clearTimeout(t); document.removeEventListener("pointerdown", outside, true); };
  }, [onClose]);

  function build(): EventInput {
    const base = { title: title.trim() || "(No title)", notes: "", date: date || q.date, book: null, tags: [], done: false };
    if (allDay || !start) return { ...base, start: null, end: null };
    const s = toMinutes(start);
    let e = toMinutes(end || start);
    if (e <= s) e = Math.min(s + 60, LAST_MIN); // an end at or before the start becomes one hour
    return { ...base, start: hhmm(s), end: hhmm(e) };
  }
  async function save(andOpen: boolean) {
    const input = build();
    onClose();
    try {
      const filing = productFiling(); // an event made while a product is selected belongs to it
      const id = await call("create_event", { input: filing.tag ? { ...input, book: input.book ?? filing.book, tags: input.tags.includes(filing.tag) ? input.tags : [...input.tags, filing.tag] } : input });
      await reload();
      if (andOpen) openItem("event", id);
    } catch (err) { toast(String(err), true); await reload("page"); }
  }

  return (
    <div ref={box} className="quick-create" role="dialog" aria-label="New event"
      onKeyDown={(ev) => {
        if (!(ev.target instanceof Node && box.current?.contains(ev.target))) return; // keys inside the date and time pickers are theirs
        if (ev.key === "Escape") { ev.stopPropagation(); onClose(); }
        else if (ev.key === "Enter" && !(ev.target instanceof HTMLButtonElement)) { ev.preventDefault(); void save(false); }
      }}>
      <Input className="qc-title h-auto rounded-none border-0 bg-transparent px-0 shadow-none" placeholder="Add title" aria-label="Title" autoComplete="off" maxLength={200} autoFocus value={title} onChange={(e) => setTitle(e.target.value)} />
      <div className="qc-row">
        <DatePicker aria-label="Date" value={date} onChange={(d) => { if (d) setDate(d); }} />
        <Label className="qc-allday"><Checkbox aria-label="All day" checked={allDay} onCheckedChange={setAllDay} />All day</Label>
      </div>
      <span className="qc-times" hidden={allDay}>
        <TimePicker aria-label="Start" className="w-24" value={start} onChange={(v) => { if (v) setStart(v); }} />–
        <TimePicker aria-label="End" className="w-24" value={end} onChange={(v) => { if (v) setEnd(v); }} />
      </span>
      <div className="qc-actions"><Button onClick={() => void save(true)}>More options</Button><Button variant="default" onClick={() => void save(false)}>Save</Button></div>
    </div>
  );
}

// ---- time grid -----------------------------------------------------------------------------------

const minutesAt = (col: HTMLElement, clientY: number) => (clientY - col.getBoundingClientRect().top) / PX * 60;

// The day column nearest to a horizontal position (so dragging past the edge sticks to the last column).
function colNear(x: number): HTMLElement | null {
  const cols = [...document.querySelectorAll<HTMLElement>(".day-col")];
  let best: HTMLElement | null = null, dist = Infinity;
  for (const c of cols) {
    const r = c.getBoundingClientRect();
    const d = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    if (d < dist) { best = c; dist = d; }
  }
  return best;
}

/** Runs `move` for pointer moves until the pointer is released or cancelled, then `end`. */
function track(move: (e: PointerEvent) => void, end: (cancelled: boolean) => void) {
  const stop = (cancelled: boolean) => () => {
    document.removeEventListener("pointermove", move);
    document.removeEventListener("pointerup", up);
    document.removeEventListener("pointercancel", cancel);
    end(cancelled);
  };
  const up = stop(false), cancel = stop(true);
  document.addEventListener("pointermove", move);
  document.addEventListener("pointerup", up);
  document.addEventListener("pointercancel", cancel);
}

/** A small monogram on an event that is filed in a product (only when there is more than one product to tell apart). */
function ProductMark({ e }: { e: EventView }) {
  const p = S.products.products.length > 1 ? productOfEvent(e) : null;
  return p ? <span className="inline-flex" title={`Filed in ${p.name}`}><Monogram product={p} size={12} /><span className="sr-only">{p.name}</span></span> : null;
}

function EventBlockView({ b, style, dragging, onDrag }: { b: EventBlock; style: CSSProperties; dragging: boolean; onDrag: (ev: ReactPointerEvent, e: EventView, mode: "move" | "resize") => void }) {
  const e = b.e;
  return (
    <div className={"blk event" + (dragging ? " dragging" : "") + (e.done ? " is-done" : "")} style={style} tabIndex={0} role="button" data-id={e.id}
      onKeyDown={(ev) => { if (ev.key === "Enter") openItem("event", e.id); }} onPointerDown={(ev) => onDrag(ev, e, "move")}>
      <span className="dot-red" />
      <div className="b-title" title={`${e.title || "Untitled"}, ${label(e)}`}><ProductMark e={e} /> {e.title || "Untitled"}</div>
      <div className="b-time">{dragging ? `${timeLabel(hhmm(b.start))}–${timeLabel(hhmm(b.end))}` : label(e)}</div>
      {e.link && <JoinIcon link={e.link} className="on-block" />}
      {!e.readonly && <div className="resize-handle" title="Drag to change the end time" onPointerDown={(ev) => onDrag(ev, e, "resize")} />}
    </div>
  );
}

function TaskBlockView({ t, style }: { t: TaskView; style: CSSProperties }) {
  return (
    <div className="blk task" style={style} tabIndex={0} role="button" data-id={t.id} onClick={(ev) => { ev.stopPropagation(); openItem("task", t.id); }}
      onPointerDown={(ev) => ev.stopPropagation()} onKeyDown={(ev) => { if (ev.key === "Enter") openItem("task", t.id); }}>
      <div className="b-title">{t.title || "Untitled"}</div><div className="b-time">{timeLabel(t.time)}</div>
    </div>
  );
}

function TimeGrid({ quick, setQuick }: { quick: Quick | null; setQuick: (q: Quick | null) => void }) {
  const days = visibleDays();
  const [drag, setDrag] = useState<Drag | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const showNow = days.includes(S.today);

  // Opens an hour above now, or at 7:00 on other weeks; only when the shown days change, so scrolling stays put.
  useLayoutEffect(() => { if (scroller.current) scroller.current.scrollTop = Math.max(0, px((showNow ? nowMin : 7 * 60) - 60)); }, [days.join(), cal.view]); // eslint-disable-line react-hooks/exhaustive-deps

  // Press on empty time and drag down (or up) to choose the range. A plain click picks one hour.
  function startCreate(ev: ReactPointerEvent<HTMLDivElement>, date: string) {
    const col = ev.currentTarget;
    if (ev.button !== 0 || ev.target !== col) return;
    setQuick(null);
    const origin = minutesAt(col, ev.clientY), y0 = ev.clientY;
    let { from, to } = clickRange(origin);
    let moved = false;
    const none: Rect = { left: 0, right: 0, top: 0 };
    const ghostOnly = () => setQuick({ date, start: from, end: to, rect: none, ghost: { date, from, to } }); // a ghost while dragging; the box opens on release
    ghostOnly();
    track((e) => {
      if (!moved && Math.abs(e.clientY - y0) < 5) return;
      moved = true;
      ({ from, to } = dragRange(origin, minutesAt(col, e.clientY)));
      ghostOnly();
    }, (cancelled) => {
      if (cancelled) { setQuick(null); return; }
      const r = col.getBoundingClientRect();
      setQuick({ date, start: from, end: to, rect: { left: r.left, right: r.right, top: r.top + px(from) }, ghost: { date, from, to }, open: true });
    });
    ev.preventDefault();
  }

  // Press an event: a click opens it, a drag moves it (to another day or time), and the bottom edge resizes.
  function startDrag(ev: ReactPointerEvent, e: EventView, mode: "move" | "resize") {
    if (ev.button !== 0 || !e.start) return;
    ev.stopPropagation();
    ev.preventDefault();
    if (e.readonly) { if (mode === "move") openItem("event", e.id); return; } // Google events are read-only: open, never move
    const hasEnd = Boolean(e.end);
    const s0 = toMinutes(e.start);
    const e0 = shownEnd(s0, e.end ? toMinutes(e.end) : null);
    let start = s0, end = e0, date = e.date, dragging = false;
    const x0 = ev.clientX, y0 = ev.clientY;
    track((m) => {
      if (!dragging && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return;
      dragging = true;
      const delta = (m.clientY - y0) / PX * 60;
      if (mode === "resize") end = resizeEnd(s0, e0, delta);
      else {
        ({ start, end } = moveRange(s0, e0, delta));
        const colDate = colNear(m.clientX)?.dataset.date;
        if (colDate) date = colDate;
      }
      setDrag({ id: e.id, date, start, end });
    }, async (cancelled) => {
      if (!dragging) { if (!cancelled) openItem("event", e.id); return; }
      if (cancelled || (date === e.date && start === s0 && end === e0)) { setDrag(null); return; }
      await saveEvent(e, { date, start: hhmm(start), end: hasEnd || mode === "resize" || end !== start + 30 ? hhmm(end) : null });
      setDrag(null);
    });
  }

  return (
    <>
      <div className="grid-head" style={{ "--cols": days.length } as CSSProperties}>
        <div className="gutter-pad" />
        {days.map((d) => (
          <button key={d} className={"col-head" + (d === S.today ? " today" : "")} onClick={() => showDay(d)}>
            <b>{d === S.today ? "Today" : weekdayShort(d)}</b><span>{Number(d.slice(8))}</span>
          </button>
        ))}
      </div>
      <div className="allday" style={{ "--cols": days.length } as CSSProperties}>
        <div className="gutter-pad small">All-day</div>
        {days.map((d) => (
          <div key={d} className="allday-cell" onClick={(ev) => { if (ev.target === ev.currentTarget) { const r = ev.currentTarget.getBoundingClientRect(); setQuick({ date: d, start: null, end: null, rect: r, ghost: undefined, open: true }); } }}>
            {eventsOn(d).filter((e) => !e.start).map((e) => <div key={e.id} className="pill event" tabIndex={0} role="button" onClick={() => openItem("event", e.id)}><ProductMark e={e} /> {e.title || "Untitled"}</div>)}
            {tasksOn(d).filter((t) => !t.time).map((t) => <div key={t.id} className={"pill task" + (t.status === "done" ? " is-done" : "")} tabIndex={0} role="button" onClick={() => openItem("task", t.id)}>{t.title || "Untitled"}</div>)}
          </div>
        ))}
      </div>
      <div className="grid-scroll" ref={scroller}>
        <div className="grid-body" style={{ "--cols": days.length, "--px": `${PX}px`, height: 24 * PX } as CSSProperties}>
          <div className="gutter">{Array.from({ length: 23 }, (_, i) => <div key={i} className="hour-label" style={{ top: (i + 1) * PX }}>{`${String(i + 1).padStart(2, "0")}:00`}</div>)}</div>
          {days.map((d) => {
            const items: Block[] = [
              ...eventsOn(d).filter((e): e is TimedEvent => Boolean(e.start) && e.id !== drag?.id).map((e): EventBlock => ({ kind: "event", e, id: e.id, start: toMinutes(e.start), end: Math.max(toMinutes(e.end ?? e.start), toMinutes(e.start) + 30) })),
              ...tasksOn(d).filter((t): t is TimedTask => Boolean(t.time)).map((t): TaskBlock => ({ kind: "task", t, id: t.id, start: toMinutes(t.time), end: toMinutes(t.time) + 45 })),
            ];
            const dragged = drag && drag.date === d ? S.events.find((e) => e.id === drag.id) : undefined;
            const ghost = quick?.ghost?.date === d ? quick.ghost : null;
            return (
              <div key={d} className={"day-col" + (d === S.today ? " today" : "")} data-date={d} onPointerDown={(ev) => startCreate(ev, d)}>
                {layoutDay(items).map((it) => {
                  const width = 100 / it.lanes;
                  const style: CSSProperties = { top: px(it.start), height: blockHeight(it.start, it.end), left: `calc(${it.lane * width}% + 2px)`, width: `calc(${width}% - 4px)` };
                  return it.kind === "event" ? <EventBlockView key={it.id} b={it} style={style} dragging={false} onDrag={startDrag} /> : <TaskBlockView key={it.id} t={it.t} style={style} />;
                })}
                {dragged && drag && (
                  <EventBlockView b={{ kind: "event", e: dragged, id: dragged.id, start: drag.start, end: drag.end }} dragging onDrag={startDrag}
                    style={{ top: px(drag.start), height: blockHeight(drag.start, drag.end), left: 2, width: "calc(100% - 4px)", zIndex: 5 }} />
                )}
                {ghost && <div className="blk ghost" style={{ top: px(ghost.from), height: px(ghost.to - ghost.from) }}>{`${timeLabel(hhmm(ghost.from))} – ${timeLabel(hhmm(ghost.to))}`}</div>}
              </div>
            );
          })}
          {showNow && <div className="now-line" style={{ top: px(nowMin) }}><span>{`${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}`}</span></div>}
        </div>
      </div>
    </>
  );
}

// ---- month ----------------------------------------------------------------------------------------

function MonthView({ setQuick }: { setQuick: (q: Quick | null) => void }) {
  const year = Number(anchorDay().slice(0, 4)), month = Number(anchorDay().slice(5, 7)) - 1;
  const weeks = monthGrid(year, month);
  const [dropDate, setDropDate] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);

  // Drag an event onto another day to move it there (its time of day stays the same).
  function startMonthDrag(ev: ReactPointerEvent, e: EventView) {
    if (ev.button !== 0) return;
    ev.stopPropagation();
    ev.preventDefault();
    let dragging = false, target: string | null = null;
    const x0 = ev.clientX, y0 = ev.clientY;
    track((m) => {
      if (!dragging && Math.hypot(m.clientX - x0, m.clientY - y0) < 5) return;
      dragging = true;
      setDragId(e.id);
      const cell = document.elementsFromPoint(m.clientX, m.clientY).find((n): n is HTMLElement => n instanceof HTMLElement && n.classList.contains("month-cell"));
      target = cell?.dataset.date ?? null;
      setDropDate(target);
    }, async (cancelled) => {
      setDropDate(null);
      setDragId(null);
      if (!dragging) { if (!cancelled) openItem("event", e.id); return; }
      if (!cancelled && target && target !== e.date) await saveEvent(e, { date: target });
    });
  }

  return (
    <>
      <div className="month-head">{(weeks[0] ?? []).map((d) => <div key={d}>{weekdayShort(d)}</div>)}</div>
      <div className="month-body">
        {weeks.map((w) => (
          <div key={w[0]} className="month-row">
            {w.map((d) => {
              const events = eventsOn(d), tasks = tasksOn(d);
              const entries: ({ kind: "event"; e: EventView } | { kind: "task"; t: TaskView })[] = [...events.map((e) => ({ kind: "event" as const, e })), ...tasks.map((t) => ({ kind: "task" as const, t }))];
              return (
                <div key={d} className={"month-cell" + (d === S.today ? " today" : "") + (Number(d.slice(5, 7)) - 1 !== month ? " other" : "") + (dropDate === d ? " drop-target" : "")} data-date={d}
                  onClick={(ev) => { if (ev.target instanceof Element && ev.target.closest(".mini, .more, .month-num")) return; setQuick({ date: d, start: null, end: null, rect: ev.currentTarget.getBoundingClientRect(), open: true }); }}>
                  <button className="month-num" title={`Open ${shortDate(d)}`} onClick={(ev) => { ev.stopPropagation(); showDay(d); }}>{Number(d.slice(8))}</button>
                  {entries.slice(0, 3).map((en) => en.kind === "task"
                    ? <div key={en.t.id} className={"mini task" + (en.t.status === "done" ? " is-done" : "")} tabIndex={0} role="button" onClick={() => openItem("task", en.t.id)}>{en.t.title || "Untitled"}</div>
                    : <div key={en.e.id} className={"mini event" + (dragId === en.e.id ? " dragging" : "")} tabIndex={0} role="button" onPointerDown={(ev) => startMonthDrag(ev, en.e)}
                        onKeyDown={(ev) => { if (ev.key === "Enter") openItem("event", en.e.id); }}><ProductMark e={en.e} /> {(en.e.start ? timeLabel(en.e.start) + " " : "") + (en.e.title || "Untitled")}</div>)}
                  {entries.length > 3 && <button className="muted more" onClick={(ev) => { ev.stopPropagation(); showDay(d); }}>{`${entries.length - 3} more`}</button>}
                </div>
              );
            })}
          </div>
        ))}
      </div>
    </>
  );
}

// ---- page and keyboard ------------------------------------------------------------------------------

export function CalendarPage() {
  if (!cal.anchor) cal.anchor = S.today;
  const [title, sub] = titleFor();
  const [quick, setQuickState] = useState<Quick | null>(null);
  const setQuick = (q: Quick | null) => setQuickState(q);
  useEffect(() => { openQuickFromKeyboard = (q) => setQuickState({ ...q, open: true }); return () => { openQuickFromKeyboard = null; }; }, []);
  const closeQuick = () => setQuickState(null);
  return (
    <>
      <PageHeader title={title} sub={sub ?? undefined}>
        <Button size="sm" title="Go to today (T)" onClick={() => { cal.anchor = S.today; void reload("page"); }}>Today</Button>
        <div className="flex">
          <Button size="sm" className="w-8 rounded-r-none px-0" aria-label="Previous (K)" title="Previous (K)" onClick={() => step(-1)}><Icon name="chevron-left" /></Button>
          <Button size="sm" className="-ml-px w-8 rounded-l-none px-0" aria-label="Next (J)" title="Next (J)" onClick={() => step(1)}><Icon name="chevron-right" /></Button>
        </div>
        {activeProduct() && (
          <label className="flex items-center gap-2 text-sm" title="Hide events filed in another product. Events without a product and Google events always stay."><Switch checked={calendarOnlyProduct()} onCheckedChange={(b) => void setCalendarOnlyProduct(b)} aria-label="Only this product" />Only {activeProduct()!.name}</label>
        )}
        <Select className="h-8 w-auto" aria-label="Calendar view" value={cal.view} onChange={(e) => { if (isView(e.target.value)) setView(e.target.value); }}>
          {VIEWS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </PageHeader>
      {cal.view === "month" ? <MonthView setQuick={setQuick} /> : <TimeGrid quick={quick} setQuick={setQuick} />}
      {quick?.open && <QuickCreate key={`${quick.date}${quick.start}${quick.end}`} q={quick} onClose={closeQuick} />}
    </>
  );
}

// Google Calendar's single-key shortcuts. Returns true when the key was used.
export function calendarKey(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">): boolean {
  if (e.ctrlKey || e.metaKey || e.altKey) return false;
  const k = e.key.toLowerCase();
  const views: Record<string, CalView> = { d: "day", "1": "day", w: "week", "7": "week", m: "month", "4": "4days", "5": "workweek" };
  const view = views[k];
  if (view) setView(view);
  else if (k === "t") { cal.anchor = S.today; void reload("page"); }
  else if (k === "j" || k === "n" || k === "arrowright") step(1);
  else if (k === "k" || k === "p" || k === "arrowleft") step(-1);
  else if (k === "c") {
    const now = new Date();
    const m = Math.min(Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30, DAY_MIN - 60);
    openQuickFromKeyboard?.({ date: S.today, start: m, end: m + 60, rect: { left: window.innerWidth / 2 - 150, right: window.innerWidth / 2 + 150, top: 160 } });
  } else return false;
  return true;
}
