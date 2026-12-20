// The Today, Upcoming, Events and Tasks pages.

import { useRef, useState, type DragEvent } from "react";
import { addDays, dayLabel, shortDate } from "./dates";
import { openItem } from "./nav";
import { S } from "./store";
import { GroupPanel } from "./components/group-panel";
import { createTaskFromText, dayEntries, saveTask, taskGroups, type DayEntry } from "./tasks";
import type { TaskView } from "./api";
import type { TaskStatus } from "./types";
import { ask } from "./ui";
import { EventRow, TaskRow, TaskCard } from "./components/task-row";
import { useFlip } from "./components/use-flip";
import { Button } from "./components/ui/button";
import { Empty } from "./components/ui/empty";
import { Icon } from "./components/ui/icon";
import { PageHeader } from "./components/ui/page-header";
import { ToggleGroup } from "./components/ui/toggle-group";
import { cn } from "./components/ui/cn";

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const byTime = (a: TaskView, b: TaskView) => (a.time ?? "99:99").localeCompare(b.time ?? "99:99");
const Entry = ({ en }: { en: DayEntry }) => (en.kind === "task" ? <TaskRow t={en.t} /> : <EventRow e={en.e} />);

// ---- Today ----------------------------------------------------------------------------------------

export function TodayPage() {
  const today = S.today;
  const [day, setDay] = useState(today);
  const stripStart = day < today ? day : today;
  const isToday = day === today;
  const overdue = isToday ? S.tasks.filter((t) => !t.parent && t.status !== "done" && t.due && t.due < today) : [];
  const entries = dayEntries(day);
  const events = entries.filter((e) => e.kind === "event").length;
  const open = entries.filter((e): e is Extract<DayEntry, { kind: "task" }> => e.kind === "task" && e.t.status !== "done");
  const important = open.filter((e) => e.t.priority === 3).length + overdue.filter((t) => t.priority === 3).length;
  const hour = new Date().getHours();
  const greet = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const title = isToday ? "Today" : dayLabel(day, today);
  const dateText = new Date(day + "T00:00").toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

  return (
    <>
      <PageHeader title={title} sub={dateText}>
        <Button onClick={() => setDay(today)} title="Go to today">Today</Button>
        <Button aria-label="Previous day" title="Previous day" onClick={() => setDay(addDays(day, -1))}><Icon name="chevron-left" /></Button>
        <Button aria-label="Next day" title="Next day" onClick={() => setDay(addDays(day, 1))}><Icon name="chevron-right" /></Button>
      </PageHeader>
      <div className="date-strip" role="tablist">
        {Array.from({ length: 21 }, (_, i) => {
          const d = addDays(stripStart, i);
          return (
            <button key={d} className={"day-pill" + (d === day ? " selected" : "")} role="tab" aria-selected={d === day} onClick={() => setDay(d)}>
              <b>{Number(d.slice(8))}</b><span>{new Date(d + "T00:00").toLocaleString("en", { weekday: "short" })}</span>
            </button>
          );
        })}
      </div>
      <p className="summary">
        <span className="font-medium text-foreground">{isToday ? greet : dayLabel(day, today)}.</span> {plural(events, "event")}, {plural(open.length + overdue.length, "open task")}{important > 0 && <>, <span className="font-medium text-[var(--pr-3)]">{important} important</span></>}.
      </p>
      <div className="list">
        {overdue.length > 0 && <GroupPanel title="Overdue" count={overdue.length} tone="alert">{overdue.map((t) => <TaskRow key={t.id} t={t} showDate />)}</GroupPanel>}
        {entries.some((en) => en.kind === "event") && <GroupPanel title={title} count={entries.filter((en) => en.kind === "event").length}>{entries.filter((en) => en.kind === "event").map((en) => <Entry key={en.key.id} en={en} />)}</GroupPanel>}
        {entries.some((en) => en.kind === "task") && <GroupPanel title={isToday ? "Due today" : "Tasks"} count={entries.filter((en) => en.kind === "task").length}>{entries.filter((en) => en.kind === "task").map((en) => <Entry key={en.key.id} en={en} />)}</GroupPanel>}
        {!overdue.length && !entries.length && <Empty>Nothing planned. Use the search bar to add something.</Empty>}
      </div>
    </>
  );
}

// ---- Upcoming (and Events: the same list restricted to events) --------------------------------------

export function AgendaPage({ title, sub, tasks = true, events = true, days = 30 }: { title: string; sub?: string; tasks?: boolean; events?: boolean; days?: number }) {
  const today = S.today;
  const groups = Array.from({ length: days }, (_, i) => ({ i, d: addDays(today, i) }))
    .map(({ i, d }) => ({ i, d, entries: dayEntries(d).filter((e) => (e.kind === "task" ? tasks : events)) }))
    .filter((g) => g.entries.length > 0);
  return (
    <>
      <PageHeader title={title} sub={sub} />
      <div className="agenda">
        {groups.map(({ i, d, entries }) => (
          <section key={d} className="day-group">
            <div className="day-label"><div className={"big" + (i === 0 ? " red" : "")}>{dayLabel(d, today)}</div><div className="muted">{shortDate(d).slice(5)}</div></div>
            <div className="cards">{entries.map((en) => <Entry key={en.key.id} en={en} />)}</div>
          </section>
        ))}
        {groups.length === 0 && <Empty>Nothing coming up.</Empty>}
      </div>
    </>
  );
}

// ---- Tasks: grouped list or board -------------------------------------------------------------------

type View = "list" | "board";
const COLUMNS: readonly (readonly [TaskStatus, string])[] = [["todo", "To do"], ["doing", "In progress"], ["waiting", "Waiting"], ["done", "Done"]];

export function TaskList({ tasks, emptyText = "No tasks yet." }: { tasks: TaskView[]; emptyText?: string }) {
  const groups = taskGroups(tasks);
  if (!groups.length) return <Empty>{emptyText}</Empty>;
  return (
    <div className="agenda">
      {groups.map((g) => (
        <section key={g.label + (g.date ?? "")} className="day-group">
          <div className="day-label"><div className="big">{g.label}</div><div className="muted">{plural(g.tasks.length, "task")}</div></div>
          <div className="cards">{[...g.tasks].sort(byTime).map((t) => <TaskRow key={t.id} t={t} showDate={g.label === "Overdue"} />)}</div>
        </section>
      ))}
    </div>
  );
}

function Column({ status, label, tasks }: { status: TaskStatus; label: string; tasks: TaskView[] }) {
  const [over, setOver] = useState(false);
  const drop = async (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    const t = S.tasks.find((x) => x.id === e.dataTransfer.getData("text/plain"));
    if (t && t.status !== status) await saveTask(t, { status });
  };
  return (
    <div className={cn("col", over && "over")} data-status={status} onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={(e) => { if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setOver(false); }} onDrop={(e) => void drop(e)}>
      <div className="col-head">
        <b>{label}</b><span className="muted">{tasks.length}</span>
        <Button variant="ghost" className="ml-auto size-8 px-0" title={`New task in ${label}`} aria-label={`New task in ${label}`} onClick={async () => {
          const title = await ask({ title: `New task in ${label}`, value: "", ok: "Create" });
          if (!title) return;
          const id = await createTaskFromText(title, { status });
          if (id) openItem("task", id);
        }}><Icon name="plus" /></Button>
      </div>
      <div className="col-cards">
        {tasks.length ? tasks.map((t) => <TaskCard key={t.id} t={t} />) : <div className="empty-note small">Drop tasks here</div>}
      </div>
    </div>
  );
}

export function TasksPage() {
  const [view, setView] = useState<View>(localStorage.getItem("nf.tasksView") === "list" ? "list" : "board");
  const root = useRef<HTMLDivElement>(null);
  useFlip(root);
  return (
    <div ref={root} className="contents">
      <PageHeader title="Board" sub="Drag cards between columns to change their status">
        <ToggleGroup<View> label="View" value={view} onValueChange={(v) => { setView(v); localStorage.setItem("nf.tasksView", v); }}
          items={[{ value: "list", label: "List view", text: "List", content: <Icon name="list" /> }, { value: "board", label: "Board view", text: "Board", content: <Icon name="columns-3" /> }]} />
      </PageHeader>
      {view === "board"
        ? <div className="kanban">{COLUMNS.map(([key, label]) => <Column key={key} status={key} label={label} tasks={S.tasks.filter((t) => t.status === key).sort(byTime)} />)}</div>
        : <TaskList tasks={S.tasks} />}
    </div>
  );
}
