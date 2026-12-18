// Briefing: everything that still needs doing, in one place, from your own tasks, Jira, today's calendar and
// the to-dos written in recent meeting notes. Optionally a short reminder once a day. All of it is read from
// what Noteforge already holds on this computer; nothing is sent anywhere.

import { useCallback, useEffect, useState } from "react";
import type { BriefNoteItem } from "./bindings/BriefNoteItem";
import type { BriefStatus } from "./bindings/BriefStatus";
import type { BriefTask } from "./bindings/BriefTask";
import { go, openItem } from "./nav";
import { S } from "./store";
import { addLink } from "./tasklinks";
import { createTaskFromText } from "./tasks";
import { call, toast } from "./ui";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Icon } from "./components/ui/icon";
import { Input } from "./components/ui/input";
import { PageHeader } from "./components/ui/page-header";
import { Switch } from "./components/ui/switch";

const when = (d: string | null) => (d ? ` · ${d}` : "");

function TaskRows({ rows }: { rows: BriefTask[] }) {
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {rows.map((t) => (
        <li key={t.id}>
          <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm !border-0 !bg-transparent !shadow-none hover:!bg-muted" onClick={() => openItem("task", t.id)}>
            <span className="grow truncate">{t.title}</span>
            {t.priority >= 3 && <Badge variant="red">high</Badge>}
            {t.source === "jira" && <Badge>Jira</Badge>}
            <span className="shrink-0 text-xs text-muted-foreground">{t.status}{when(t.due)}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

function Section({ title, count, tone, children }: { title: string; count: number; tone?: "alert"; children: React.ReactNode }) {
  if (count === 0) return null;
  return (
    <Card className="flex flex-col gap-1 p-3">
      <h2 className={`px-2 text-sm font-semibold ${tone === "alert" ? "text-destructive" : ""}`}>{title} <span className="font-normal text-muted-foreground">({count})</span></h2>
      {children}
    </Card>
  );
}

function NoteItems({ items, onMade }: { items: BriefNoteItem[]; onMade: () => void }) {
  const [done, setDone] = useState<Set<string>>(new Set());
  async function make(i: BriefNoteItem) {
    const id = await createTaskFromText(i.text, { notes: addLink("", i.note_title) });
    if (id) { setDone((d) => new Set(d).add(i.note_id + i.text)); toast("Task created"); onMade(); }
  }
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {items.map((i) => {
        const key = i.note_id + i.text;
        return (
          <li key={key} className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted">
            <span className="grow">{i.text}<button className="ml-2 text-xs text-muted-foreground hover:underline" onClick={() => { go({ page: "notes" }); openItem("note", i.note_id); }}>{i.note_title}</button></span>
            <Button disabled={done.has(key)} onClick={() => void make(i)}>{done.has(key) ? "Added" : "Make task"}</Button>
          </li>
        );
      })}
    </ul>
  );
}

export function BriefPage() {
  const [st, setSt] = useState<BriefStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [time, setTime] = useState("08:30");
  const load = useCallback(() => call("brief_status").then((s) => { setSt(s); setTime(s.settings.time); }).catch((e) => toast(String(e), true)), []);
  useEffect(() => { void load(); }, [load, S.tasks, S.events]);

  async function refresh() {
    setBusy(true);
    try {
      // ask every connection for fresh data first (each one does nothing if it is not connected)
      await Promise.allSettled([call("jira_refresh"), call("gcal_refresh")]);
      await load();
    } finally { setBusy(false); }
  }
  async function save(patch: Partial<{ enabled: boolean; time: string; weekdaysOnly: boolean }>) {
    if (!st) return;
    try {
      const s = await call("brief_set_settings", { enabled: st.settings.enabled, time: st.settings.time, weekdaysOnly: st.settings.weekdays_only, ...patch });
      setSt({ ...st, settings: s });
    } catch (e) { toast(String(e), true); setTime(st.settings.time); }
  }

  if (!st) return <PageHeader title="Briefing" sub="What still needs doing." />;
  const b = st.brief;
  const total = b.overdue.length + b.today.length + b.from_notes.length;
  return (
    <>
      <PageHeader title="Briefing" sub={`${b.date} · ${b.open_local} of your own and ${b.open_jira} Jira tasks are open`}>
        <Button disabled={busy} onClick={() => void refresh()}><Icon name="refresh-cw" /> Refresh</Button>
      </PageHeader>
      <div className="flex max-w-3xl flex-col gap-3">
        <Card className="flex flex-wrap items-center gap-3 p-3 text-sm">
          <Icon name="bell" />
          <span className="grow">Looked in: your tasks, {st.jira_connected ? "Jira" : <button className="underline" onClick={() => go({ page: "settings" })}>Jira (not connected)</button>}, {st.calendar_connected ? "your calendar" : <button className="underline" onClick={() => go({ page: "settings" })}>calendar (not connected)</button>}, and meeting notes from the last 14 days.</span>
        </Card>
        {total === 0 && b.events_today.length === 0 && <Card className="p-4 text-sm">Nothing is overdue or due today, and no meeting notes have loose to-dos. 🎉</Card>}
        <Section title="Overdue" count={b.overdue.length} tone="alert"><TaskRows rows={b.overdue} /></Section>
        <Section title="Due today" count={b.today.length}><TaskRows rows={b.today} /></Section>
        <Section title="Events today" count={b.events_today.length}>
          <ul className="m-0 flex list-none flex-col p-0">
            {b.events_today.map((e) => (
              <li key={e.id}><button className="flex w-full gap-3 rounded-md px-2 py-1.5 text-left text-sm !border-0 !bg-transparent !shadow-none hover:!bg-muted" onClick={() => openItem("event", e.id)}><span className="w-12 shrink-0 text-muted-foreground">{e.start ?? "all day"}</span>{e.title}</button></li>
            ))}
          </ul>
        </Section>
        <Section title="From recent meetings (not tasks yet)" count={b.from_notes.length}><NoteItems items={b.from_notes} onMade={() => void load()} /></Section>
        <Section title="Next 7 days" count={b.soon.length}><TaskRows rows={b.soon} /></Section>
        <Section title="No date" count={b.undated.length}><TaskRows rows={b.undated} /></Section>

        <Card className="flex flex-col gap-3 p-4 text-sm">
          <h2 className="font-semibold">Daily reminder</h2>
          <div className="flex items-center gap-3">
            <Switch aria-label="Send a daily reminder" checked={st.settings.enabled} onCheckedChange={(on) => void save({ enabled: on })} />
            <span>Show a notification once a day with the counts (no task titles, so nothing private shows on a locked screen). It comes while Noteforge is running; if the computer was asleep, when it wakes.</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2">At <Input aria-label="Reminder time" type="time" className="w-28" value={time} onChange={(e) => setTime(e.target.value)} onBlur={() => { if (time !== st.settings.time && time) void save({ time }); }} /></label>
            <label className="flex items-center gap-2"><Switch aria-label="Only on weekdays" checked={st.settings.weekdays_only} onCheckedChange={(on) => void save({ weekdaysOnly: on })} /> Only on weekdays</label>
            <Button onClick={() => void call("brief_test").catch((e) => toast(String(e), true))}>Show a test reminder</Button>
          </div>
        </Card>
      </div>
    </>
  );
}
