// Product: for a product owner. The language model on this computer reads your recent meeting notes and
// transcripts and lists feature ideas that people asked for or complained about. Ideas that look like an issue
// on your Jira list are marked so you do not add them twice. Nothing leaves this computer; Jira is only read.

import { useEffect, useRef, useState } from "react";
import type { PoIdea } from "./bindings/PoIdea";
import type { PoStatus } from "./bindings/PoStatus";
import { go, openItem } from "./nav";
import { addLink } from "./tasklinks";
import { createTaskFromText } from "./tasks";
import { call, toast } from "./ui";
import { Badge } from "./components/ui/badge";
import { Button, Chip } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Icon } from "./components/ui/icon";
import { PageHeader } from "./components/ui/page-header";
import { Select } from "./components/ui/select";
import { Alert } from "./components/ui/alert";
import { AskChat } from "./components/ask-chat";
import { addSampleMeetings } from "./samples";
import { reload } from "./store";

/** The idea as text for a Jira story or an email; copied to the clipboard on request. */
export function ideaText(i: PoIdea): string {
  const lines = [`Feature idea: ${i.title}`, i.why && `Why: ${i.why}`, i.quote && `Evidence: "${i.quote}"${i.quote_found ? "" : " (not found word for word in the notes)"}`, `Raised in: ${i.sources.map((s) => s.title).join(", ")}`];
  if (i.similar_key) lines.push(`Possibly the same as ${i.similar_key}: ${i.similar_title}`);
  return lines.filter(Boolean).join("\n");
}

function Idea({ i }: { i: PoIdea }) {
  const [made, setMade] = useState(false);
  const open = (id: string) => { go({ page: "notes" }); openItem("note", id); };
  async function makeTask() {
    const id = await createTaskFromText(`Idea: ${i.title}`, { notes: addLink(i.why, i.sources[0]?.title ?? "") });
    if (id) { setMade(true); toast("Task created"); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(ideaText(i)); toast("Copied"); } catch { toast("Could not copy", true); }
  }
  return (
    <Card className="flex flex-col gap-2 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="grow font-semibold">{i.title}</h2>
        {i.sources.length > 1 && <Badge>{i.sources.length} meetings</Badge>}
        {i.is_new && <Badge variant="green">New</Badge>}
        {i.similar_key && <span title={i.similar_title ?? ""}><Badge variant="amber">Maybe already {i.similar_key}</Badge></span>}
      </div>
      {i.why && <div>{i.why}</div>}
      {i.quote && <blockquote className="border-l-2 border-border pl-3 text-muted-foreground">“{i.quote}”{!i.quote_found && <span className="ml-2 text-xs">(not found word for word: check the note)</span>}</blockquote>}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        From: {i.sources.map((s) => <Chip key={s.id} onClick={() => open(s.id)}>{s.title}</Chip>)}
        <span className="grow" />
        <Button size="sm" onClick={() => void copy()}><Icon name="copy" /> Copy for Jira</Button>
        <Button size="sm" variant="secondary" disabled={made} onClick={() => void makeTask()}>{made ? "Task added" : "Make task"}</Button>
      </div>
    </Card>
  );
}

// Ready-made actions on your meeting notes, for a product owner. Each one is a question the model answers from your notes.
const RECIPES = [
  "List recent todos",
  "Write weekly recap",
  "Write a PRD from what customers asked for",
  "What are customers asking for?",
  "Draft user stories from my last meeting",
  "Which decisions were made this week?",
];

export function ProductPage() {
  const [st, setSt] = useState<PoStatus | null>(null);
  const [days, setDays] = useState("30");
  const [ready, setReady] = useState<boolean | null>(null);
  const [jira, setJira] = useState<boolean | null>(null);
  const timer = useRef<number | undefined>(undefined);

  useEffect(() => {
    call("meet_status").then((s) => setReady(!!s.models.find((m) => m.id === s.settings.llm)?.installed)).catch(() => setReady(null));
    call("jira_status").then((s) => setJira(s.connected)).catch(() => setJira(null));
    call("po_status").then(setSt).catch(() => {});
  }, []);
  useEffect(() => {
    if (st?.phase !== "running") return;
    timer.current = window.setTimeout(() => { call("po_status").then(setSt).catch(() => {}); }, 600);
    return () => window.clearTimeout(timer.current);
  }, [st]);

  async function start() {
    try {
      await call("po_start", { days: Number(days) });
      setSt(await call("po_status"));
    } catch (e) { toast(String(e), true); }
  }
  const running = st?.phase === "running";
  return (
    <>
      <PageHeader title="Product" sub="Feature ideas from your meetings, checked against your Jira list. Read on this computer; nothing is sent anywhere.">
        <Select aria-label="Which meetings" className="w-40" value={days} disabled={running} onChange={(e) => setDays(e.target.value)}>
          <option value="7">Last 7 days</option><option value="14">Last 14 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
        </Select>
        <Button variant="secondary" disabled={running} title="Adds three made-up meeting notes tagged “sample” so you can try this page" onClick={() => void addSampleMeetings().then(async (n) => { await reload(); toast(`${n} sample meetings added (tag: sample)`); }).catch((e) => toast(String(e), true))}>Add sample meetings</Button>
        {running ? <Button onClick={() => void call("po_cancel")}>Stop</Button> : <Button variant="default" disabled={ready === false} onClick={() => void start()}><Icon name="lightbulb" /> Find ideas</Button>}
      </PageHeader>
      <AskChat home examples={RECIPES} placeholder="What are customers asking for?" />
      <div className="mx-auto mt-10 flex max-w-3xl flex-col gap-3">
        <h2 className="text-lg font-semibold">Feature ideas</h2>
        {ready === false && (
          <Card className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <Icon name="download" /><span className="grow">This needs the summary model that writes your meeting notes. Download it once, then it works offline.</span>
            <Button variant="default" onClick={() => go({ page: "meetings" })}>Open Meetings &gt; Models</Button>
          </Card>
        )}
        {jira === false && (
          <Card className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <span className="grow">Jira is not connected, so ideas cannot be compared with your backlog. To compare with a whole project, connect Jira and set its search (JQL) to that project.</span>
            <Button onClick={() => go({ page: "settings" })}>Open settings</Button>
          </Card>
        )}
        {!st?.done && !running && <div className="text-sm text-muted-foreground">Press “Find ideas”. The model reads up to 8 recent meeting notes (summary and transcript) and lists what people asked for or complained about, with a quote as evidence. It takes a minute or two; check the quotes before you act on an idea.</div>}
        {running && <Card className="p-3 text-sm" role="status">{st?.progress || "Working…"}</Card>}
        {st?.error && <Alert variant="destructive">{st.error}</Alert>}
        {st && (st.done || st.ideas.length > 0) && !running && (
          <div className="text-sm text-muted-foreground">
            {st.ideas.length === 0 ? "No feature ideas found." : `${st.ideas.length} idea${st.ideas.length === 1 ? "" : "s"}`} from {st.notes_read.length} meeting note{st.notes_read.length === 1 ? "" : "s"}{st.jira_issues > 0 ? `, compared with ${st.jira_issues} Jira issues` : ""}.{st.saved_ms ? ` Saved run from ${new Date(st.saved_ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}; ideas marked New were not in the run before it.` : ""}
          </div>
        )}
        {st?.ideas.map((i) => <Idea key={i.title} i={i} />)}
      </div>
    </>
  );
}
