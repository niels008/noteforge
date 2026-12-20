// The right-hand panel: the inbox when nothing is open, and the detail editors for a task or an event.

import { flyToTrash } from "./motion";
import { useEffect, useState } from "react";
import type { EventView, LinkRef, TaskInput, TaskView, TextLink } from "./api";
import { closeItem, openItem } from "./nav";
import { defaultEnd } from "./quickadd";
import { S, reload, subtasksOf } from "./store";
import { addLink, removeLink } from "./tasklinks";
import { createTaskFromText, dayEntries, saveTask } from "./tasks";
import { saveEvent } from "./events";
import { ask, call, toast } from "./ui";
import { recordMeeting } from "./MeetPrompt";
import { EventDone, EventRow, TaskRow } from "./components/task-row";
import { TagEditor } from "./components/tag-editor";
import { useAutosave } from "./components/use-autosave";
import { Button } from "./components/ui/button";
import { DatePicker } from "./components/ui/date-picker";
import { TimePicker } from "./components/ui/time-picker";
import { Empty } from "./components/ui/empty";
import { Field } from "./components/ui/field";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { LinkedNote } from "./components/linked-note";
import { RichText } from "./components/rich-text";
import { Combobox } from "./components/ui/combobox";
import { Progress } from "./components/ui/progress";
import { PriorityMark, StatusLozenge } from "./components/task-parts";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu";
import { Select } from "./components/ui/select";

const TITLE = "h-auto rounded-none shadow-none w-full border-0 bg-transparent px-0 py-1.5 text-2xl font-bold tracking-tight outline-none placeholder:text-muted-foreground focus-visible:outline-0";
/** One section of the Inbox list: its own bordered group with a title and how many items it holds. */
const RailGroup = ({ title, count, tone, children }: { title: string; count: number; tone?: "alert"; children: React.ReactNode }) => (
  <section className={`rail-group${tone ? " " + tone : ""}`} aria-label={title}>
    <header className="rail-group-head"><h3>{title}</h3><span className="count">{count}</span></header>
    {children}
  </section>
);

function CloseButton() {
  return <Button variant="ghost" className="size-8 px-0" title="Close" aria-label="Close" onClick={closeItem}><Icon name="x" /></Button>;
}

// ---- inbox ----------------------------------------------------------------------------------------

export function InboxPanel() {
  const [text, setText] = useState("");
  const today = S.today;
  const top = S.tasks.filter((t) => !t.parent && t.status !== "done");
  const overdue = top.filter((t) => t.due && t.due < today);
  const inbox = top.filter((t) => !t.due);
  const todays = dayEntries(today);
  const todayEvents = todays.flatMap((en) => (en.kind === "event" ? [en] : []));
  const todayTasks = todays.flatMap((en) => (en.kind === "task" ? [en] : []));
  return (
    <>
      <header className="rail-head"><h2>Inbox</h2></header>
      <div className="quick-new">
        <Input className="new-task-input h-auto rounded-none border-0 bg-transparent px-0 shadow-none" placeholder="New task" aria-label="New task" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) { const v = text; setText(""); void createTaskFromText(v); } }} />
      </div>
      <div className="list">
        {overdue.length > 0 && <RailGroup title="Overdue" count={overdue.length} tone="alert">{overdue.map((t) => <TaskRow key={t.id} t={t} showDate compact />)}</RailGroup>}
        {inbox.length > 0 && <RailGroup title="Inbox" count={inbox.length}>{inbox.map((t) => <TaskRow key={t.id} t={t} compact />)}</RailGroup>}
        {todayEvents.length > 0 && <RailGroup title="Today" count={todayEvents.length}>{todayEvents.map((en) => <EventRow key={en.key.id} e={en.e} compact />)}</RailGroup>}
        {todayTasks.length > 0 && <RailGroup title="Due today" count={todayTasks.length}>{todayTasks.map((en) => <TaskRow key={en.key.id} t={en.t} compact />)}</RailGroup>}
        {!overdue.length && !inbox.length && !todays.length && <div className="empty-note small">All clear.</div>}
      </div>
    </>
  );
}

// ---- task detail ----------------------------------------------------------------------------------

export function TaskDetail({ id }: { id: string }) {
  const t = S.tasks.find((x) => x.id === id);
  if (!t) return <Empty>This task no longer exists.</Empty>;
  return t.readonly ? <JiraTaskView key={t.id} t={t} /> : <TaskForm key={t.id} t={t} />;
}

const PRIORITIES: [string, string][] = [["0", "No priority"], ["1", "Low"], ["2", "Medium"], ["3", "High"]];

// A task from Jira: read-only here. Change it in Jira.
function JiraTaskView({ t }: { t: TaskView }) {
  const first = t.notes.split("\n")[0];
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2"><Icon name="square-check-big" className="size-4" /><span className="grow text-sm text-muted-foreground">Jira · read-only</span><CloseButton /></div>
      <h3 className="text-lg font-semibold">{t.title}</h3>
      <div className="text-sm">{first?.replace("Jira · ", "")}{t.due ? ` · due ${t.due}` : ""}{t.priority ? ` · ${["", "low", "medium", "high"][t.priority] ?? ""} priority` : ""}</div>
      <div><Button variant="default" onClick={() => void call("jira_open", { id: t.id }).catch((er) => toast(String(er), true))}>Open in Jira</Button></div>
    </div>
  );
}

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => <section className="flex flex-col"><h3 className="mb-2 text-sm font-semibold">{title}</h3>{children}</section>;

function TaskForm({ t }: { t: TaskView }) {
  const parent = t.parent ? S.tasks.find((x) => x.id === t.parent) : undefined;
  const [title, setTitle] = useState(t.title);
  const [notes, setNotes] = useState(t.notes);
  const [links, setLinks] = useState<TextLink[]>([]);
  const [names, setNames] = useState<LinkRef[]>([]);
  const [sub, setSub] = useState("");
  const subs = subtasksOf(t.id);
  const save = (patch: Partial<TaskInput>) => saveTask(t, patch, "detail");
  const text = useAutosave(() => save({ title, notes }));

  useEffect(() => { call("note_names").then(setNames).catch(() => {}); }, []);
  useEffect(() => { call("links_in", { text: notes }).then(setLinks).catch(() => {}); }, [notes]);

  const setNotesNow = (next: string) => { setNotes(next); void saveTask(t, { title, notes: next }, "detail"); };
  async function openLinked(l: TextLink) {
    if (l.id) { openItem("note", l.id); return; }
    const n = await call("create_note", { book: null, tag: null, status: null }); // a link to a note that does not exist yet creates it
    const nid = await call("update_note", { id: n.id, title: l.target, body: "", pinned: false });
    await reload();
    openItem("note", nid);
  }
  function addNoteLink(typed: string) {
    const v = typed.trim();
    const known = names.find((n) => n.title.toLowerCase() === v.toLowerCase());
    setNotesNow(addLink(notes, known ? known.title : v));
  }
  async function addSub() {
    const v = sub.trim();
    if (!v) return;
    setSub("");
    await call("create_task", { input: { title: v, notes: "", status: "todo", priority: 0, due: null, time: null, parent: t.id, book: t.book ?? null, tags: [...t.tags] } }); // a subtask stays in its parent's product
    await reload("detail");
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon name="square-check-big" className="size-4" />
        {parent && <><button type="button" className="max-w-40 truncate border-0 bg-transparent p-0 text-muted-foreground underline-offset-2 hover:underline" onClick={() => openItem("task", parent.id)}>{parent.title}</button><span>/</span></>}
        <span>Task</span><span className="grow" /><CloseButton />
      </div>
      <Input className={TITLE} value={title} placeholder="Task title" aria-label="Title" onChange={(e) => { setTitle(e.target.value); text.schedule(); }} />
      <div className="flex flex-wrap items-center gap-3"><StatusLozenge t={t} big /></div>

      <Section title="Details">
        <div className="grid grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-3 gap-y-2.5 text-sm">
          <span className="text-muted-foreground">Priority</span>
          <Select aria-label="Priority" value={String(t.priority)} onChange={(e) => void save({ priority: Number(e.target.value) })}>{PRIORITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select>
          <span className="text-muted-foreground">Due</span>
          <div className="flex flex-wrap gap-2">
            <DatePicker clearable className="w-auto min-w-40 grow" aria-label="Due date" placeholder="No due date" value={t.due} onChange={(d) => void save({ due: d, time: d ? t.time : null })} />
            <TimePicker clearable className="w-28 shrink-0" aria-label="Time" disabled={!t.due} value={t.time} onChange={(v) => void save({ time: v })} />
          </div>
          <span className="text-muted-foreground">Folder</span>
          <Select aria-label="Folder" value={t.book ?? ""} onChange={(e) => void save({ book: e.target.value || null })}>
            <option value="">No folder</option>{S.side.books.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
          </Select>
          <span className="text-muted-foreground">Tags</span>
          <TagEditor ids={t.tags} onChange={(tags) => void save({ tags })} />
        </div>
      </Section>

      <Section title="Description">
        <RichText label="Description" placeholder="Add a description…" value={notes} noteNames={names} onChange={(v) => { setNotes(v); text.schedule(); }} onBlur={text.flush} />
        {/* Notes linked from this task: [[Note]] links in the description, shown as chips you can open or remove. */}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {links.map((l) => (
            <span key={l.target} className={"chip link-chip" + (l.id ? "" : " missing")} title={l.id ? "Open this note" : "This note does not exist yet: click to create it"}>
              <button type="button" className="link-open" onClick={() => void openLinked(l)}><Icon name="file-text" />{l.title}</button>
              <button type="button" className="x" title={`Unlink ${l.title}`} aria-label={`Unlink ${l.title}`} onClick={() => setNotesNow(removeLink(notes, l.target))}><Icon name="x" className="size-3" /></button>
            </span>
          ))}
          <LinkInput names={names} onAdd={addNoteLink} />
        </div>
        {/* Each linked note that exists is shown here and can be edited in place. */}
        {links.filter((l) => l.id).map((l) => <LinkedNote key={l.id} id={l.id as string} names={names} />)}
      </Section>

      {!t.parent && (
        <Section title="Subtasks">
          {subs.length > 0 && (() => {
            const done = subs.filter((x) => x.status === "done").length;
            const pct = Math.round((100 * done) / subs.length);
            return <div className="mb-2 flex items-center gap-3 text-sm"><Progress className="grow" value={pct} aria-label="Subtasks done" /><span className="tabular-nums text-muted-foreground">{pct}% Done</span></div>;
          })()}
          {subs.length > 0 && (
            <div className="mb-2 overflow-hidden rounded-md border border-border">
              {subs.map((s) => (
                <div key={s.id} className="flex items-center gap-2 border-b border-border px-2 py-1.5 last:border-b-0 hover:bg-muted">
                  <Icon name="square-check-big" className="size-4 shrink-0 text-muted-foreground" />
                  <button type="button" className={"min-w-0 grow truncate border-0 bg-transparent p-0 text-left text-sm text-foreground" + (s.status === "done" ? " line-through opacity-70" : "")} title={s.title} onClick={() => openItem("task", s.id)}>{s.title}</button>
                  <PriorityMark priority={s.priority} />
                  <StatusLozenge t={s} />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild><Button variant="ghost" size="icon" className="size-7" aria-label={`More for ${s.title}`}><Icon name="ellipsis" /></Button></DropdownMenuTrigger>
                    <DropdownMenuContent align="end">
                      <DropdownMenuItem onSelect={() => openItem("task", s.id)}>Open</DropdownMenuItem>
                      <DropdownMenuItem className="text-destructive" onSelect={async () => { await flyToTrash(s.id); await call("delete_task", { id: s.id }); await reload(); }}>Delete</DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              ))}
            </div>
          )}
          <div className="flex items-center gap-2">
            <Input placeholder="Create a subtask…" aria-label="Add subtask" autoComplete="off" value={sub} onChange={(e) => setSub(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addSub(); } }} />
            <Button disabled={!sub.trim()} onClick={() => void addSub()}>Add</Button>
          </div>
        </Section>
      )}
      <Button variant="destructive" onClick={async () => {
        if (!(await ask({ title: `Delete "${t.title || "Untitled"}"?`, text: subs.length ? "Its subtasks are deleted too." : "", ok: "Delete", danger: true }))) return;
        await flyToTrash(t.id);
        await call("delete_task", { id: t.id });
        closeItem();
        await reload();
      }}>Delete task</Button>
    </div>
  );
}

function LinkInput({ names, onAdd }: { names: LinkRef[]; onAdd: (typed: string) => void }) {
  return <Combobox label="Link a note" placeholder="Search your notes…" options={names.slice(0, 200).map((n) => n.title)} onPick={onAdd} createText={(t) => `Link “${t}”`} />;
}

// ---- event detail ---------------------------------------------------------------------------------

export function EventDetail({ id }: { id: string }) {
  const e = S.events.find((x) => x.id === id);
  if (!e) return <Empty>This event no longer exists.</Empty>;
  return e.readonly ? <GoogleEventView key={e.id} e={e} /> : <EventForm key={e.id} e={e} />;
}

// An event from Google Calendar: read-only here (change it in Google Calendar). Meet events can be joined and recorded.
function GoogleEventView({ e }: { e: EventView }) {
  const meet = /https:\/\/meet\.google\.com\/\S+/.exec(e.notes)?.[0] ?? null;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2"><Icon name="calendar" className="size-4" /><span className="grow text-sm text-muted-foreground">Google Calendar · read-only</span><CloseButton /></div>
      <h3 className="text-lg font-semibold">{e.title || "Untitled"}</h3>
      <div className="text-sm">{e.date}{e.start ? ` · ${e.start}${e.end ? `–${e.end}` : ""}` : " · all day"}</div>
      {meet && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void call("open_external", { url: meet }).catch((er) => toast(String(er), true))}>Join Meet</Button>
          <Button variant="default" onClick={() => void recordMeeting(e.id)}><Icon name="mic" />Record this meeting</Button>
        </div>
      )}
      {!meet && <Button variant="default" onClick={() => void recordMeeting(e.id)}><Icon name="mic" />Record this meeting</Button>}
    </div>
  );
}

function EventForm({ e }: { e: EventView }) {
  const [title, setTitle] = useState(e.title);
  const [notes, setNotes] = useState(e.notes);
  const save = (patch: Parameters<typeof saveEvent>[1]) => saveEvent(e, patch, "detail");
  const text = useAutosave(() => save({ title, notes }));
  const [names, setNames] = useState<LinkRef[]>([]);
  useEffect(() => { call("note_names").then(setNames).catch(() => {}); }, []);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">{e.readonly ? <span className="dot-red big" /> : <label className="flex cursor-pointer items-center gap-2 text-sm"><EventDone e={e} />Done</label>}<span className="grow" /><CloseButton /></div>
      <Input className={TITLE} value={title} placeholder="Event title" aria-label="Title" onChange={(ev) => { setTitle(ev.target.value); text.schedule(); }} />
      <div className="flex flex-wrap gap-2">
        <DatePicker className="w-auto" aria-label="Date" value={e.date} onChange={(d) => { if (d) void save({ date: d }); }} />
        <TimePicker clearable className="w-28" aria-label="Start" value={e.start} onChange={(v) => {
          // Moving or clearing the start keeps the end valid: no start means no end.
          if (!v) void save({ start: null, end: null });
          else void save({ start: v, end: e.end && e.end >= v ? e.end : defaultEnd(v) });
        }} />
        <TimePicker clearable className="w-28" aria-label="End" disabled={!e.start} value={e.end} onChange={(v) => void save({ end: v && e.start && v >= e.start ? v : null })} />
      </div>
      <Field label="Folder">
        <Select value={e.book ?? ""} onChange={(ev) => void save({ book: ev.target.value || null })}>
          <option value="">No folder</option>{S.side.books.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
      </Field>
      <TagEditor ids={e.tags} onChange={(tags) => void save({ tags })} />
      <RichText label="Notes" placeholder="Write a note…" value={notes} noteNames={names} onChange={(v) => { setNotes(v); text.schedule(); }} onBlur={text.flush} />
      <Button variant="destructive" onClick={async () => {
        if (!(await ask({ title: `Delete "${e.title || "Untitled"}"?`, ok: "Delete", danger: true }))) return;
        await call("delete_event", { id: e.id });
        closeItem();
        await reload();
      }}>Delete event</Button>
    </div>
  );
}
