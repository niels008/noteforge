// A task or event as one row in a list. Clicking or pressing Enter opens it in the side panel;
// task rows can be dragged onto a board column.

import type { EventView, TagView, TaskView } from "../api";
import { isOverdue, shortDate, timeLabel, timeLeft } from "../dates";
import { openItem } from "../nav";
import { S, subtasksOf } from "../store";
import { Badge, TagBadge } from "./ui/badge";
import { Icon } from "./ui/icon";
import { Checkbox } from "./ui/checkbox";
import { saveEvent } from "../events";
import { call, toast } from "../ui";
import { joinLabel } from "../joinlink";
import { celebrate } from "../motion";
import { FolderPick, PriorityPick, StatusLozenge } from "./task-parts";

export interface RowOpts { showDate?: boolean; compact?: boolean }


/** Resolves ids to the tags that still exist. */
export const tagsOf = (ids: string[]): TagView[] => ids.map((id) => S.tagById.get(id)).filter((t): t is TagView => t !== undefined);

export function TaskRow({ t, showDate = false, compact = false }: { t: TaskView } & RowOpts) {
  const subs = subtasksOf(t.id);
  const left = t.status !== "done" ? timeLeft(t.due, t.time) : null;
  const late = t.status !== "done" && isOverdue(t.due, t.time);
  const subDone = subs.filter((s) => s.status === "done").length;
  const hasMeta = true; // every task shows its status, so there is always a line under the title
  return (
    <div className={`item task${t.status === "done" ? " is-done" : ""}${compact ? " compact" : ""}`} tabIndex={0} draggable data-id={t.id}
      onClick={() => openItem("task", t.id)}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) openItem("task", t.id); }}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }}>
      <div className="body">
        <div className="title">{t.title || "Untitled"}</div>
        {hasMeta && (
          <div className="meta">
            <StatusLozenge t={t} />
            <PriorityPick t={t} text />
            {showDate && t.due && <span className="muted">{shortDate(t.due)}</span>}
            {t.time && <span className={late ? "time late" : "time"}>{timeLabel(t.time)}</span>}
            {tagsOf(t.tags).slice(0, 3).map((tg) => <TagBadge key={tg.id} tag={tg} />)}
            <FolderPick t={t} />
            {left && <Badge>{left}</Badge>}
            {subs.length > 0 && <Badge>{subDone}/{subs.length}</Badge>}
          </div>
        )}
      </div>
    </div>
  );
}

/** The tick that marks an event as done (not for Google events, which are read only here). */
export function EventDone({ e }: { e: EventView }) {
  return <Checkbox checked={e.done} aria-label={e.done ? `Mark “${e.title}” as not done` : `Mark “${e.title}” as done`}
    onCheckedChange={(on) => { void saveEvent(e, { done: on }).then(() => { if (on) setTimeout(() => celebrate(e.id), 240); }); }} />;
}

/** A small video button that opens the meeting link without opening the event. */
export function JoinIcon({ link, className = "" }: { link: string; className?: string }) {
  return (
    <button type="button" className={"join-icon " + className} title={joinLabel(link)} aria-label={joinLabel(link)}
      onPointerDown={(ev) => ev.stopPropagation()} onClick={(ev) => { ev.stopPropagation(); void call("open_external", { url: link }).catch((er) => toast(String(er), true)); }}>
      <Icon name="video" className="size-3.5" />
    </button>
  );
}

export function EventRow({ e, showDate = false, compact = false }: { e: EventView } & RowOpts) {
  const when = [showDate && shortDate(e.date), e.start ? timeLabel(e.start) + (e.end ? "–" + timeLabel(e.end) : "") : "All day"].filter(Boolean).join(" ");
  return (
    <div className={`item event${compact ? " compact" : ""}${e.done ? " is-done" : ""}`} tabIndex={0} role="button" data-id={e.id}
      onClick={() => openItem("event", e.id)}
      onKeyDown={(ev) => { if (ev.key === "Enter" && ev.target === ev.currentTarget) openItem("event", e.id); }}>
      {e.readonly ? <span className="dot-red" /> : <span className="ev-check" onClick={(ev) => ev.stopPropagation()} onKeyDown={(ev) => ev.stopPropagation()}><EventDone e={e} /></span>}
      <div className="body">
        <div className="title">{e.title || "Untitled"}</div>
        <div className="meta"><span className="muted">{when}</span>{tagsOf(e.tags).slice(0, 3).map((tg) => <TagBadge key={tg.id} tag={tg} />)}</div>
      </div>
      {e.link && <JoinIcon link={e.link} />}
    </div>
  );
}

/** A task on the board, like a Jira card: title, coloured status, tags and folder, then the tick, date, subtasks and priority icon. */
export function TaskCard({ t }: { t: TaskView }) {
  const subs = subtasksOf(t.id);
  const late = t.status !== "done" && isOverdue(t.due, t.time);
  const parent = t.parent ? S.tasks.find((x) => x.id === t.parent) : undefined;
  return (
    <div className={`item task-card p${t.priority}${t.status === "done" ? " is-done" : ""}`} tabIndex={0} draggable data-id={t.id}
      onClick={() => openItem("task", t.id)}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) openItem("task", t.id); }}
      onDragStart={(e) => { e.dataTransfer.setData("text/plain", t.id); e.dataTransfer.effectAllowed = "move"; }}>
      <div className="flex w-full flex-col gap-2">
        <div className="title text-sm leading-snug font-medium">{t.title || "Untitled"}</div>
        {parent && <button type="button" title={`Subtask of ${parent.title}`} className="flex w-fit max-w-full items-center gap-1 truncate rounded-md border border-border bg-transparent px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted" onClick={(e) => { e.stopPropagation(); openItem("task", parent.id); }}><Icon name="square-check-big" className="size-3.5 shrink-0" /><span className="truncate">{parent.title}</span></button>}
        <div className="flex flex-wrap items-center gap-1.5"> {/* no status here: the column is the status */}
          {tagsOf(t.tags).slice(0, 3).map((tg) => <TagBadge key={tg.id} tag={tg} />)}
          <FolderPick t={t} />
        </div>
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          {t.due && <span className={late ? "time late" : ""}>{shortDate(t.due)}{t.time ? ` ${timeLabel(t.time)}` : ""}</span>}
          {subs.length > 0 && <span>{subs.filter((s) => s.status === "done").length}/{subs.length} subtasks</span>}
          <span className="grow" />
          <PriorityPick t={t} />
        </div>
      </div>
    </div>
  );
}
