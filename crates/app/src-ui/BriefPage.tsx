// Briefing: everything that still needs doing, in one place, from your own tasks, Jira, today's calendar and
// the to-dos written in recent meeting notes. Optionally a short reminder once a day. All of it is read from
// what Noteforge already holds on this computer; nothing is sent anywhere.

import { TimePicker } from "./components/ui/time-picker";
import { useCallback, useEffect, useState } from "react";
import type { BriefNoteItem } from "./bindings/BriefNoteItem";
import type { BriefStatus } from "./bindings/BriefStatus";
import type { BriefTask } from "./bindings/BriefTask";
import { go, openItem } from "./nav";
import { S, reload } from "./store";
import { addLink } from "./tasklinks";
import { createTaskFromText } from "./tasks";
import { call, toast } from "./ui";
import { Badge } from "./components/ui/badge";
import { Button, Chip, LinkButton, RowButton } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Icon } from "./components/ui/icon";
import { PageHeader } from "./components/ui/page-header";
import { Switch } from "./components/ui/switch";
import { Label } from "./components/ui/label";

const when = (d: string | null) => (d ? ` · ${d}` : "");

function TaskRows({ rows }: { rows: BriefTask[] }) {
  return (
    <ul className="m-0 flex list-none flex-col p-0">
      {rows.map((t) => (
        <li key={t.id}>
          <RowButton onClick={() => openItem("task", t.id)}>
            <span className="grow truncate">{t.title}</span>
            {t.priority > 0 && <Badge variant={t.priority >= 3 ? "red" : t.priority === 2 ? "amber" : "default"}>{["", "Low", "Medium", "High"][t.priority]} priority</Badge>}
            {t.source === "jira" && <Badge>Jira</Badge>}
            <span className="shrink-0 text-xs text-muted-foreground">{({ todo: "To do", doing: "In progress", waiting: "Waiting", done: "Done" } as Record<string, string>)[t.status] ?? t.status}{when(t.due)}</span>
          </RowButton>
        </li>
      ))}
    </ul>
  );
}

function Section({ title, count, tone, children }: { title: string; count: number; tone?: "alert"; children: React.ReactNode }) {
  if (count === 0) return null;
  return (
    <section className="flex flex-col gap-1 border-t border-border py-4 first:border-t-0 first:pt-1">
      <h2 className={`px-2 text-sm font-semibold ${tone === "alert" ? "text-destructive" : ""}`}>{title} <span className="font-normal text-muted-foreground">({count})</span></h2>
      {children}
    </section>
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
            <span className="grow">{i.text}<Chip className="ml-2" onClick={() => { go({ page: "notes" }); openItem("note", i.note_id); }}>{i.note_title}</Chip></span>
            <Button size="sm" disabled={done.has(key)} onClick={() => void make(i)}>{done.has(key) ? "Added" : "Make task"}</Button>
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
  const [recapBusy, setRecapBusy] = useState(false);
  async function saveRecap(enabled: boolean, time: string) {
    if (!st) return;
    try { setSt({ ...st, settings: await call("brief_set_recap", { enabled, time }) }); } catch (e) { toast(String(e), true); }
  }
  async function writeRecapNow() {
    setRecapBusy(true);
    try {
      const id = await call("recap_now");
      await reload();
      toast("Weekly recap written");
      openItem("note", id);
    } catch (e) { toast(String(e), true); } finally { setRecapBusy(false); }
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
          <span className="grow">Looked in: your tasks, {st.jira_connected ? "Jira" : <LinkButton onClick={() => go({ page: "settings" })}>Jira (not connected)</LinkButton>}, {st.calendar_connected ? "your calendar" : <LinkButton onClick={() => go({ page: "settings" })}>calendar (not connected)</LinkButton>}, and meeting notes from the last 14 days.</span>
        </Card>
        {total === 0 && b.events_today.length === 0 && <Card className="p-4 text-sm">Nothing is overdue or due today, and no meeting notes have loose to-dos. 🎉</Card>}
        <Card className="flex flex-col px-3 py-2">
        <Section title="Overdue" count={b.overdue.length} tone="alert"><TaskRows rows={b.overdue} /></Section>
        <Section title="Due today" count={b.today.length}><TaskRows rows={b.today} /></Section>
        <Section title="Events today" count={b.events_today.length}>
          <ul className="m-0 flex list-none flex-col p-0">
            {b.events_today.map((e) => (
              <li key={e.id}><RowButton className="gap-3" onClick={() => openItem("event", e.id)}><span className="w-12 shrink-0 text-muted-foreground">{e.start ?? "all day"}</span>{e.title}</RowButton></li>
            ))}
          </ul>
        </Section>
        <Section title="From recent meetings (not tasks yet)" count={b.from_notes.length}><NoteItems items={b.from_notes} onMade={() => void load()} /></Section>
        <Section title="Next 7 days" count={b.soon.length}><TaskRows rows={b.soon} /></Section>
        <Section title="No date" count={b.undated.length}><TaskRows rows={b.undated} /></Section>
        </Card>

        <Card className="flex flex-col gap-3 p-4 text-sm">
          <h2 className="text-sm font-semibold">Daily reminder</h2>
          <div className="flex items-center gap-3">
            <Switch aria-label="Send a daily reminder" checked={st.settings.enabled} onCheckedChange={(on) => void save({ enabled: on })} />
            <span>Show a notification once a day with the counts (no task titles, so nothing private shows on a locked screen). It comes while Noteforge is running; if the computer was asleep, when it wakes.</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Label className="flex items-center gap-2">At <TimePicker aria-label="Reminder time" className="w-28" value={time} onChange={(v) => { if (v) { setTime(v); if (v !== st.settings.time) void save({ time: v }); } }} /></Label>
            <Label className="flex items-center gap-2"><Switch aria-label="Only on weekdays" checked={st.settings.weekdays_only} onCheckedChange={(on) => void save({ weekdaysOnly: on })} /> Only on weekdays</Label>
            <Button onClick={() => void call("brief_test").catch((e) => toast(String(e), true))}>Show a test reminder</Button>
          </div>
        </Card>

        <Card className="flex flex-col gap-3 p-4 text-sm">
          <h2 className="text-sm font-semibold">Weekly recap</h2>
          <div className="flex items-center gap-3">
            <Switch aria-label="Write a weekly recap" checked={st.settings.recap_enabled} onCheckedChange={(on) => void saveRecap(on, st.settings.recap_time)} />
            <span>On Fridays the language model on this computer reads the meeting notes of the last 7 days and writes a recap as a note in the Recaps folder. Nothing leaves this computer. It needs the summary model and Noteforge running; if a meeting is being recorded it waits.</span>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Label className="flex items-center gap-2">At <TimePicker aria-label="Recap time" className="w-28" value={st.settings.recap_time} onChange={(v) => { if (v && v !== st.settings.recap_time) void saveRecap(st.settings.recap_enabled, v); }} /> on Friday</Label>
            <Button disabled={recapBusy} onClick={() => void writeRecapNow()}>{recapBusy ? "Writing…" : "Write it now"}</Button>
          </div>
        </Card>
      </div>
    </>
  );
}
