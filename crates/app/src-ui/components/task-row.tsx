// A task or event as one row in a list. Clicking or pressing Enter opens it in the side panel;
// task rows can be dragged onto a board column.

import type { EventView, TagView, TaskView } from "../api";
import { isOverdue, shortDate, timeLabel, timeLeft } from "../dates";
import { openItem } from "../nav";
import { S, subtasksOf } from "../store";
import { saveTask } from "../tasks";
import type { TaskStatus } from "../types";
import { Badge, TagBadge } from "./ui/badge";
import { Icon } from "./ui/icon";
import { PriorityMark, StatusLozenge } from "./task-parts";

export interface RowOpts { showDate?: boolean; compact?: boolean }

const STATUS_TEXT: Record<TaskStatus, string> = { todo: "to do", doing: "in progress", waiting: "waiting", done: "done" };
const PRIORITY_TEXT = ["", "low priority", "medium priority", "high priority"];

/** Resolves ids to the tags that still exist. */
export const tagsOf = (ids: string[]): TagView[] => ids.map((id) => S.tagById.get(id)).filter((t): t is TagView => t !== undefined);

export function TaskCheck({ t }: { t: TaskView }) {
  const done = t.status === "done";
  const prio = PRIORITY_TEXT[t.priority] ?? "";
  const state = t.status in STATUS_TEXT ? STATUS_TEXT[t.status as TaskStatus] : t.status;
  return (
    <button type="button" role="checkbox" aria-checked={done} aria-disabled={t.readonly} className={`check p${t.priority} ${t.status}`}
      title={[t.readonly ? "From Jira: change it there" : done ? "Mark as not done" : "Mark as done", prio, state].filter(Boolean).join(" · ")}
      aria-label={t.title || "Untitled task"} aria-description={[prio, state].filter(Boolean).join(", ")}
      onClick={(e) => { e.stopPropagation(); void saveTask(t, { status: done ? "todo" : "done" }); }}>{done ? "✓" : ""}</button>
  );
}

export function TaskRow({ t, showDate = false, compact = false }: { t: TaskView } & RowOpts) {
  const subs = subtasksOf(t.id);
  const left = t.status !== "done" ? timeLeft(t.due, t.time) : null;
  const late = t.status !== "done" && isOverdue(t.due, t.time);
  const book = t.book ? S.bookById.get(t.book) : null;
  const subDone = subs.filter((s) => s.status === "done").length;
  const hasMeta = true; // every task shows its status, so there is always a line under the title
  return (
    <div className={`item task${t.status === "done" ? " is-done" : ""}${compact ? " compact" : ""}`} tabIndex={0} draggable data-id={t.id}
      onClick={() => openItem("task", t.id)}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) openItem("task", t.id); }}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }}>
      <TaskCheck t={t} />
      <div className="body">
        <div className="title">{t.title || "Untitled"}</div>
        {hasMeta && (
          <div className="meta">
            <StatusLozenge t={t} />
            <PriorityMark priority={t.priority} text />
            {showDate && t.due && <span className="muted">{shortDate(t.due)}</span>}
            {t.time && <span className={late ? "time late" : "time"}>{timeLabel(t.time)}</span>}
            {tagsOf(t.tags).slice(0, 3).map((tg) => <TagBadge key={tg.id} tag={tg} />)}
            {book && <Badge><Icon name="folder" />{book.name}</Badge>}
            {left && <Badge>{left}</Badge>}
            {subs.length > 0 && <Badge>{subDone}/{subs.length}</Badge>}
          </div>
        )}
      </div>
    </div>
  );
}

export function EventRow({ e, showDate = false, compact = false }: { e: EventView } & RowOpts) {
  const when = [showDate && shortDate(e.date), e.start ? timeLabel(e.start) + (e.end ? "–" + timeLabel(e.end) : "") : "All day"].filter(Boolean).join(" ");
  return (
    <div className={`item event${compact ? " compact" : ""}`} tabIndex={0} role="button" data-id={e.id}
      onClick={() => openItem("event", e.id)}
      onKeyDown={(ev) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) openItem("event", e.id); }}>
      <span className="dot-red" />
      <div className="body">
        <div className="title">{e.title || "Untitled"}</div>
        <div className="meta"><span className="muted">{when}</span>{tagsOf(e.tags).slice(0, 3).map((tg) => <TagBadge key={tg.id} tag={tg} />)}</div>
      </div>
    </div>
  );
}

/** A task on the board, like a Jira card: title, coloured status, tags and folder, then the tick, date, subtasks and priority icon. */
export function TaskCard({ t }: { t: TaskView }) {
  const subs = subtasksOf(t.id);
  const book = t.book ? S.bookById.get(t.book) : null;
  const late = t.status !== "done" && isOverdue(t.due, t.time);
  return (
    <div className={`item task-card p${t.priority}${t.status === "done" ? " is-done" : ""}`} tabIndex={0} draggable data-id={t.id}
      onClick={() => openItem("task", t.id)}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) openItem("task", t.id); }}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }}>
      <div className="flex w-full flex-col gap-2">
        <div className="title text-sm leading-snug font-medium">{t.title || "Untitled"}</div>
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusLozenge t={t} />
          {tagsOf(t.tags).slice(0, 3).map((tg) => <TagBadge key={tg.id} tag={tg} />)}
          {book && <Badge><Icon name="folder" />{book.name}</Badge>}
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <TaskCheck t={t} />
          {t.due && <span className={late ? "time late" : ""}>{shortDate(t.due)}{t.time ? ` ${timeLabel(t.time)}` : ""}</span>}
          {subs.length > 0 && <span>{subs.filter((s) => s.status === "done").length}/{subs.length} subtasks</span>}
          <span className="grow" />
          <PriorityMark priority={t.priority} />
        </div>
      </div>
    </div>
  );
}
