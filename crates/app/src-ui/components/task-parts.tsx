// The Jira-like pieces of a task: a coloured status "lozenge" (a dropdown for your own tasks) and the priority icon.

import type { TaskView } from "../api";
import { saveTask } from "../tasks";
import type { TaskStatus } from "../types";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./ui/dropdown-menu";
import { Icon } from "./ui/icon";
import { Tip } from "./ui/tooltip";
import { cn } from "./ui/cn";

export const STATUS_LABEL: Record<TaskStatus, string> = { todo: "To do", doing: "In progress", waiting: "Waiting", done: "Done" };
export const PRIORITY_LABEL = ["No priority", "Low", "Medium", "High"] as const;
const STATUS_ORDER: TaskStatus[] = ["todo", "doing", "waiting", "done"];
const PRIORITY_ICON = ["", "chevron-down", "equal", "chevrons-up"] as const;

const statusText = (s: string) => (s in STATUS_LABEL ? STATUS_LABEL[s as TaskStatus] : s);

/** The task's status as a coloured label. For your own tasks it opens a menu to change the status; Jira tasks are read-only. */
export function StatusLozenge({ t, big = false }: { t: TaskView; big?: boolean }) {
  const cls = cn("lozenge", t.status, big && "big");
  if (t.readonly) return <span className={cls}>{statusText(t.status)}</span>;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cls} aria-label={`Status: ${statusText(t.status)}. Change`} onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {statusText(t.status)}<Icon name="chevron-down" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
        {STATUS_ORDER.map((s) => (
          <DropdownMenuItem key={s} onSelect={() => { if (s !== t.status) void saveTask(t, { status: s }); }}>
            <span className={cn("lozenge", s)}>{STATUS_LABEL[s]}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The priority as an icon (red double arrow up = high, orange = is medium, blue arrow down = low), with the word when `text` is on. */
export function PriorityMark({ priority, text = false }: { priority: number; text?: boolean }) {
  if (priority <= 0 || priority > 3) return null;
  const label = `${PRIORITY_LABEL[priority]} priority`;
  const mark = <span className={cn("prio", `p${priority}`)} aria-label={label}><Icon name={PRIORITY_ICON[priority] ?? "equal"} />{text && label}</span>;
  return text ? mark : <Tip text={label} side="top">{mark}</Tip>;
}

/** The priority of a task as a Jira-style picker: click it to choose No priority, Low, Medium or High. Jira tasks are read-only. */
export function PriorityPick({ t, text = false }: { t: TaskView; text?: boolean }) {
  if (t.readonly) return <PriorityMark priority={t.priority} text={text} />;
  const label = `${PRIORITY_LABEL[t.priority] ?? "No priority"}${t.priority > 0 ? " priority" : ""}`;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className={cn("prio prio-btn", t.priority > 0 ? `p${t.priority}` : "prio-empty")} aria-label={`Priority: ${label}. Change`}
          onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          {t.priority > 0 ? <><Icon name={PRIORITY_ICON[t.priority] ?? "equal"} />{text && label}</> : <>{text ? "Set priority" : <Icon name="equal" />}</>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" onClick={(e) => e.stopPropagation()}>
        {[3, 2, 1, 0].map((p) => (
          <DropdownMenuItem key={p} onSelect={() => { if (p !== t.priority) void saveTask(t, { priority: p }); }}>
            <span className={cn("prio", p > 0 && `p${p}`)}>{p > 0 && <Icon name={PRIORITY_ICON[p] ?? "equal"} />}{PRIORITY_LABEL[p]}</span>
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
