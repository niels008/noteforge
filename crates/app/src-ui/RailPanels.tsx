// The right-hand panel: the inbox when nothing is open, and the detail editors for a task or an event.

import { useEffect, useState } from "react";
import type { EventView, LinkRef, TaskInput, TaskView, TextLink } from "./api";
import { closeItem, openItem } from "./nav";
import { defaultEnd } from "./quickadd";
import { S, reload, subtasksOf } from "./store";
import { addLink, removeLink } from "./tasklinks";
import { createTaskFromText, dayEntries, saveTask } from "./tasks";
import { saveEvent } from "./events";
import type { TaskStatus } from "./types";
import { ask, call, toast } from "./ui";
import { recordMeeting } from "./MeetPrompt";
import { EventRow, TaskCheck, TaskRow } from "./components/task-row";
import { TagEditor } from "./components/tag-editor";
import { useAutosave } from "./components/use-autosave";
import { Button } from "./components/ui/button";
import { Empty } from "./components/ui/empty";
import { Field } from "./components/ui/field";
import { Icon } from "./components/ui/icon";
import { Input, Textarea } from "./components/ui/input";
import { Select } from "./components/ui/select";

const TITLE = "h-auto rounded-none shadow-none w-full border-0 bg-transparent px-0 py-1.5 text-2xl font-bold tracking-tight outline-none placeholder:text-muted-foreground focus-visible:outline-0";
const GroupTitle = ({ children }: { children: string }) => <div className="group-title">{children}</div>;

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
  return (
    <>
      <header className="rail-head"><h2>Inbox</h2></header>
      <div className="quick-new">
        <span className="check p0 todo" aria-hidden="true" />
        <Input className="new-task-input h-auto rounded-none border-0 bg-transparent px-0 shadow-none" placeholder="New task" aria-label="New task" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" && text.trim()) { const v = text; setText(""); void createTaskFromText(v); } }} />
      </div>
      <div className="list">
        {overdue.length > 0 && <GroupTitle>Overdue</GroupTitle>}
        {overdue.map((t) => <TaskRow key={t.id} t={t} showDate compact />)}
        {inbox.length > 0 && <GroupTitle>Inbox</GroupTitle>}
        {inbox.map((t) => <TaskRow key={t.id} t={t} compact />)}
        {todays.length > 0 && <GroupTitle>Today</GroupTitle>}
        {todays.map((en) => (en.kind === "task" ? <TaskRow key={en.key.id} t={en.t} compact /> : <EventRow key={en.key.id} e={en.e} compact />))}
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
const STATUSES: [TaskStatus, string][] = [["todo", "To do"], ["doing", "In progress"], ["waiting", "Waiting"], ["done", "Done"]];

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

function TaskForm({ t }: { t: TaskView }) {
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
    await call("create_task", { input: { title: v, notes: "", status: "todo", priority: 0, due: null, time: null, parent: t.id, book: null, tags: [] } });
    await reload("detail");
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2"><TaskCheck t={t} /><span className="grow" /><CloseButton /></div>
      <Input className={TITLE} value={title} placeholder="Task title" aria-label="Title" onChange={(e) => { setTitle(e.target.value); text.schedule(); }} />
      <div className="flex flex-wrap gap-2">
        <Input type="date" className="w-auto" aria-label="Due date" value={t.due ?? ""} onChange={(e) => void save({ due: e.target.value || null, time: e.target.value ? t.time : null })} />
        <Input type="time" className="w-auto" aria-label="Time" disabled={!t.due} value={t.time ?? ""} onChange={(e) => void save({ time: e.target.value || null })} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Priority"><Select value={String(t.priority)} onChange={(e) => void save({ priority: Number(e.target.value) })}>{PRIORITIES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Status"><Select value={t.status} onChange={(e) => void save({ status: e.target.value })}>{STATUSES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
      </div>
      <Field label="Folder">
        <Select value={t.book ?? ""} onChange={(e) => void save({ book: e.target.value || null })}>
          <option value="">No folder</option>{S.side.books.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
      </Field>
      <TagEditor ids={t.tags} onChange={(tags) => void save({ tags })} />
      <Textarea rows={4} placeholder="Write a note…" aria-label="Notes" value={notes} onChange={(e) => { setNotes(e.target.value); text.schedule(); }} onBlur={text.flush} />
      {/* Notes linked from this task: [[Note]] links in the notes text, shown as chips you can open or remove. */}
      <div className="flex flex-wrap items-center gap-1.5">
        {links.map((l) => (
          <span key={l.target} className={"chip link-chip" + (l.id ? "" : " missing")} title={l.id ? "Open this note" : "This note does not exist yet: click to create it"}>
            <button type="button" className="link-open" onClick={() => void openLinked(l)}><Icon name="file-text" />{l.title}</button>
            <button type="button" className="x" title={`Unlink ${l.title}`} aria-label={`Unlink ${l.title}`} onClick={() => setNotesNow(removeLink(notes, l.target))}><Icon name="x" className="size-3" /></button>
          </span>
        ))}
        <LinkInput names={names} onAdd={addNoteLink} />
      </div>
      <GroupTitle>Subtasks</GroupTitle>
      <div className="list">
        {subs.map((s) => (
          <div key={s.id} className={"item task compact" + (s.status === "done" ? " is-done" : "")}>
            <TaskCheck t={s} />
            <div className="body"><div className="title">{s.title}</div></div>
            <Button variant="ghost" className="size-8 px-0" title="Delete subtask" aria-label="Delete subtask" onClick={async () => { await call("delete_task", { id: s.id }); await reload(); }}><Icon name="x" /></Button>
          </div>
        ))}
      </div>
      <div className="quick-new">
        <span className="check p0 todo" aria-hidden="true" />
        <Input className="new-task-input h-auto rounded-none border-0 bg-transparent px-0 shadow-none" placeholder="Add a subtask" aria-label="Add subtask" autoComplete="off" value={sub} onChange={(e) => setSub(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void addSub(); }} />
      </div>
      <Button variant="destructive" onClick={async () => {
        if (!(await ask({ title: `Delete "${t.title || "Untitled"}"?`, text: subs.length ? "Its subtasks are deleted too." : "", ok: "Delete", danger: true }))) return;
        await call("delete_task", { id: t.id });
        closeItem();
        await reload();
      }}>Delete task</Button>
    </div>
  );
}

function LinkInput({ names, onAdd }: { names: LinkRef[]; onAdd: (typed: string) => void }) {
  const [v, setV] = useState("");
  return (
    <>
      <Input className="h-7 w-36 rounded-full border-dashed px-3 py-0 text-xs" placeholder="+ link a note" aria-label="Link a note" list="note-options-react" autoComplete="off" value={v}
        onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && v.trim()) { e.preventDefault(); onAdd(v); setV(""); } }} />
      <datalist id="note-options-react">{names.slice(0, 200).map((n) => <option key={n.title} value={n.title} />)}</datalist>
    </>
  );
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
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2"><span className="dot-red big" /><span className="grow" /><CloseButton /></div>
      <Input className={TITLE} value={title} placeholder="Event title" aria-label="Title" onChange={(ev) => { setTitle(ev.target.value); text.schedule(); }} />
      <div className="flex flex-wrap gap-2">
        <Input type="date" required className="w-auto" aria-label="Date" value={e.date} onChange={(ev) => { if (ev.target.value) void save({ date: ev.target.value }); }} />
        <Input type="time" className="w-auto" aria-label="Start" value={e.start ?? ""} onChange={(ev) => {
          // Moving or clearing the start keeps the end valid: no start means no end.
          const v = ev.target.value;
          if (!v) void save({ start: null, end: null });
          else void save({ start: v, end: e.end && e.end >= v ? e.end : defaultEnd(v) });
        }} />
        <Input type="time" className="w-auto" aria-label="End" disabled={!e.start} value={e.end ?? ""} onChange={(ev) => void save({ end: ev.target.value && e.start && ev.target.value >= e.start ? ev.target.value : null })} />
      </div>
      <Field label="Folder">
        <Select value={e.book ?? ""} onChange={(ev) => void save({ book: ev.target.value || null })}>
          <option value="">No folder</option>{S.side.books.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
        </Select>
      </Field>
      <TagEditor ids={e.tags} onChange={(tags) => void save({ tags })} />
      <Textarea rows={5} placeholder="Write a note…" aria-label="Notes" value={notes} onChange={(ev) => { setNotes(ev.target.value); text.schedule(); }} onBlur={text.flush} />
      <Button variant="destructive" onClick={async () => {
        if (!(await ask({ title: `Delete "${e.title || "Untitled"}"?`, ok: "Delete", danger: true }))) return;
        await call("delete_event", { id: e.id });
        closeItem();
        await reload();
      }}>Delete event</Button>
    </div>
  );
}
