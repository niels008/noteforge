// Meetings: record the microphone, watch the transcript appear, and get a summary note. Everything is
// recorded, transcribed and summarized on this computer; the only network use is downloading the models once.

import { openAskAbout } from "./AskAbout";
import { CustomerPicker } from "./CustomersSettings";
import { speakerLabel, speakingNow } from "./speaker";
import { useCallback, useEffect, useRef, useState } from "react";
import type { MeetModel } from "./bindings/MeetModel";
import type { MeetStatus } from "./bindings/MeetStatus";
import type { NoteSummary } from "./bindings/NoteSummary";
import { call, toast } from "./ui";
import { go, openItem } from "./nav";
import { openTaskPicker } from "./TasksFromNote";
import { Button, RowButton } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Icon } from "./components/ui/icon";
import { Input, Textarea } from "./components/ui/input";
import { PageHeader } from "./components/ui/page-header";
import { Select } from "./components/ui/select";
import { Switch } from "./components/ui/switch";
import { Alert } from "./components/ui/alert";
import { PlainNotesHint } from "./VaultEncryption";
import { Progress } from "./components/ui/progress";
import { Label } from "./components/ui/label";

const size = (b: number) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };
const LANGUAGES: [string, string][] = [["auto", "Detect automatically"], ["nl", "Dutch"], ["en", "English"], ["de", "German"], ["fr", "French"], ["es", "Spanish"], ["it", "Italian"], ["pt", "Portuguese"], ["pl", "Polish"], ["tr", "Turkish"]];
const nowLabel = () => new Date().toLocaleString(undefined, { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

// Names and terms the speech engine tends to mishear. Saved when you leave the field.
function VocabularyField({ value, disabled, onSave }: { value: string; disabled: boolean; onSave: (v: string) => void }) {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  return (
    <Label className="flex flex-col gap-1 text-sm">
      <span><b>Names and terms</b> to spell correctly (one per line or separated by commas)</span>
      <Textarea aria-label="Names and terms" rows={3} maxLength={4000} disabled={disabled} spellCheck={false} placeholder="Youforce, Anna de Vries, payroll-run" value={v} onChange={(e) => setV(e.target.value)} onBlur={() => { if (v !== value) onSave(v); }} />
      <span className="text-muted-foreground">Used as a hint for the speech engine and the summary. Names of the people on a linked calendar event and its title are added automatically for that meeting.</span>
    </Label>
  );
}

function ModelRow({ m, st, busy, onGet, onRemove }: { m: MeetModel; st: MeetStatus; busy: boolean; onGet: () => void; onRemove: () => void }) {
  const dl = st.download?.id === m.id ? st.download : null;
  const pct = dl && dl.total ? Math.min(100, Math.round((dl.done / dl.total) * 100)) : 0;
  return (
    <div className="flex flex-wrap items-center gap-3 py-1.5">
      <div className="min-w-0 grow basis-52">
        <b>{m.name}</b>{m.recommended && <span className="ml-2 text-xs text-muted-foreground">recommended</span>}
        <div className="text-sm text-muted-foreground">{m.kind === "speech" ? "Speech to text" : "Summaries"} · {size(Number(m.bytes))} · {m.license}</div>
      </div>
      {dl && !dl.error && (
        <div className="flex items-center gap-2" role="status">
          <Progress value={pct} aria-label={`Downloading ${m.name}`} /> <span className="text-sm tabular-nums">{pct}%</span>
          <Button onClick={() => void call("meet_cancel_download")}>Cancel</Button>
        </div>
      )}
      {!dl && m.installed && <><span className="text-sm text-muted-foreground">Installed</span><Button disabled={busy} onClick={onRemove}>Remove</Button></>}
      {!dl && !m.installed && <Button variant={m.selected ? "default" : "outline"} disabled={busy || !!st.download} onClick={onGet}><Icon name="download" />Download</Button>}
    </div>
  );
}

export function MeetingsPage() {
  const [st, setSt] = useState<MeetStatus | null>(null);
  const [title, setTitle] = useState("");
  const [setupOpen, setSetupOpen] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [recent, setRecent] = useState<NoteSummary[]>([]);
  const phase = useRef("idle");
  const feed = useRef<HTMLDivElement>(null);

  const refresh = useCallback(async () => { try { const s = await call("meet_status"); phase.current = s.phase; setSt(s); } catch { /* call() showed why */ } }, []);
  const loadRecent = useCallback(async () => { try { setRecent((await call("list_notes", { filter: { kind: "all" }, query: "" })).filter((n) => n.id.startsWith("Meetings/") || n.id.includes("/Meetings/")).slice(0, 8)); } catch { /* shown by call() */ } }, []);
  useEffect(() => {
    void refresh(); void loadRecent();
    const t = setInterval(() => void refresh(), 600);
    const un = [window.__TAURI__?.event.listen("meet-changed", () => void refresh()), window.__TAURI__?.event.listen("data-changed", () => void loadRecent())];
    return () => { clearInterval(t); for (const u of un) void u?.then((f) => f()); };
  }, [refresh, loadRecent]);
  useEffect(() => { feed.current?.scrollTo({ top: feed.current.scrollHeight }); }, [st?.lines.length]);

  if (!st) return <><PageHeader title="Meetings" /><div className="text-sm text-muted-foreground">Loading…</div></>;

  const run = async <T,>(f: () => Promise<T>): Promise<T | undefined> => { setBusy(true); try { return await f(); } catch (e) { toast(String(e), true); return undefined; } finally { setBusy(false); } };
  const speech = st.models.find((m) => m.id === st.settings.asr);
  const summary = st.models.find((m) => m.id === st.settings.llm);
  const ready = !!speech?.installed;
  const start = async () => { const s = await run(() => call("meet_start", { startedLabel: nowLabel() })); if (s) setSt(s); };
  const stop = async () => {
    const n = await run(() => call("meet_stop", { title, notes }));
    if (n) { setTitle(""); setNotes(""); toast("Meeting saved as a note."); go({ page: "notes" }); openItem("note", n.id); void loadRecent(); }
  };
  const regenerate = async (id: string) => { const n = await run(() => call("meet_regenerate", { id })); if (n) { toast("Summary written again."); void loadRecent(); } };
  const discard = async () => { setTitle(""); setNotes(""); await run(() => call("meet_discard")); void refresh(); };
  const setSettings = async (patch: Partial<MeetStatus["settings"]>) => { const s = await run(() => call("meet_set_settings", { settings: { ...st.settings, ...patch } })); if (s) setSt(s); };
  const getModel = (m: MeetModel) => void run(() => call("meet_download_model", { id: m.id }));
  const removeModel = async (m: MeetModel) => { const s = await run(() => call("meet_remove_model", { id: m.id })); if (s) setSt(s); };

  const recording = st.phase === "recording";
  const working = st.phase === "transcribing" || st.phase === "summarizing";
  const idle = st.phase === "idle";

  return (
    <>
      <PageHeader title="Meetings" sub="Private notes from your meetings, written on this computer" />
      <div className="flex max-w-3xl flex-col gap-3">
        {st.error && <div role="alert" className="flex items-center gap-2 text-sm text-destructive">{st.error}<Button onClick={() => void call("meet_dismiss_error")}>Dismiss</Button></div>}
        {st.download?.error && <Alert variant="destructive">Download failed: {st.download.error}</Alert>}

        <Card className="flex flex-col gap-3 p-4">
          {idle && (
            <>
              <div className="flex items-center gap-2"><Icon name="mic" className="size-5" /><b>New meeting</b></div>
              <Input aria-label="Meeting title" placeholder="Title (optional)" value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
              <div className="text-sm text-muted-foreground">Records your microphone, so the other people on a call are heard when their voices come out of your speakers. <b>Tell everyone on the call that you are recording.</b> Audio is not kept unless you turn that on below, and nothing is sent anywhere.</div>
              <PlainNotesHint what="a transcript is saved as a note, so what is said in meetings is readable by any program" />
              {!ready && <div className="text-sm">Download the speech model first ({speech ? size(Number(speech.bytes)) : ""}, once).</div>}
              <div><Button variant="default" disabled={busy || !ready} onClick={() => void start()}><Icon name="mic" />Start recording</Button></div>
            </>
          )}
          {(recording || working || st.phase === "starting") && (
            <>
              <div className="flex items-center gap-3" role="status">
                <span className={"inline-block size-3 rounded-full " + (recording ? "animate-pulse bg-red-600" : "bg-muted-foreground")} />
                <b>{st.phase === "starting" ? "Starting…" : recording ? "Recording" : st.phase === "transcribing" ? "Finishing the transcript…" : "Writing the summary…"}</b>
                <span className="tabular-nums text-muted-foreground">{clock(Number(st.elapsed_ms))}</span>
                {recording && speakingNow(st.lines, Number(st.elapsed_ms)) && <span className="rounded-full bg-muted px-2 py-0.5 text-xs" aria-live="polite">{speakerLabel(speakingNow(st.lines, Number(st.elapsed_ms))!)}</span>}
                {recording && <div className="h-2 w-28 overflow-hidden rounded bg-muted" aria-hidden><div className="h-full bg-green-600 transition-[width]" style={{ width: `${Math.round(st.level * 100)}%` }} /></div>}
              </div>
              <div ref={feed} className="max-h-60 overflow-auto rounded-md border border-border bg-muted p-3 text-sm" aria-label="Live transcript" aria-live="polite">
                {st.lines.length === 0 && <span className="text-muted-foreground">{recording ? "Listening… the first words appear after a few seconds of speech." : "…"}</span>}
                {st.lines.map((l, i) => <p key={i} className="mb-2 last:mb-0"><span className="mr-2 tabular-nums text-muted-foreground">{clock(Number(l.start_ms))}</span>{l.speaker && <b className="mr-1">{l.speaker}:</b>}{l.text}</p>)}
              </div>
              {st.phase === "summarizing" && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded-md border border-border p-3 text-sm">{st.summary || "…"}</pre>}
              {(recording || st.phase === "starting") && (
                <>
                  <Textarea aria-label="My notes" rows={4} placeholder="Your own notes (added to the summary)" value={notes} onChange={(e) => setNotes(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    <Button variant="default" disabled={busy || !recording} onClick={() => void stop()}><Icon name="square" />Stop and save</Button>
                    <Button variant="destructive" disabled={busy || !recording} onClick={() => void discard()}>Discard</Button>
                  </div>
                </>
              )}
            </>
          )}
        </Card>

        {idle && recent.length > 0 && (
          <Card className="flex flex-col gap-1 p-4">
            <b>Recent meetings</b>
            <div className="text-sm text-muted-foreground">Fixed a name or deleted a line in the transcript? Open the note, edit it, then write the summary again from what it says now.</div>
            {recent.map((n) => (
              <div key={n.id} className="flex items-center gap-2">
                <RowButton className="grow" onClick={() => { go({ page: "notes" }); openItem("note", n.id); }}>{n.title}</RowButton>
                <CustomerPicker id={n.id} tags={n.tags} />
                <Button size="sm" onClick={() => openAskAbout(n.id, n.title)} title="Ask AI questions about this conversation"><Icon name="sparkles" className="size-3.5" />Ask AI</Button>
                <Button size="sm" onClick={() => openTaskPicker(n.id, n.title)} title="Make tasks from the action items and the transcript">Make tasks</Button>
                <Button disabled={busy || !summary?.installed} title={summary?.installed ? "Write the summary again from the transcript in the note" : "Download a summary model first"} onClick={() => void regenerate(n.id)}>Regenerate summary</Button>
              </div>
            ))}
          </Card>
        )}

        <details className="flex flex-col gap-3" open={setupOpen || !st.models.some((m) => m.kind === "speech" && m.installed)} onToggle={(e) => setSetupOpen(e.currentTarget.open)}>
          <summary className="w-fit cursor-pointer rounded-md px-1 py-1 text-sm font-medium text-foreground">Models and recording settings</summary>
          <div className="mt-3 flex flex-col gap-4">
        <Card className="flex flex-col gap-3 p-4">
          <b>Models</b>
          <div className="text-sm text-muted-foreground">Downloaded once, checked against a fixed checksum, and kept on this computer ({st.ram_gb} GB memory). Speech and summaries then work offline.</div>
          {st.models.filter((m) => m.kind === "speech").map((m) => <ModelRow key={m.id} m={m} st={st} busy={busy || !idle} onGet={() => getModel(m)} onRemove={() => void removeModel(m)} />)}
          {st.models.filter((m) => m.kind === "summary").map((m) => <ModelRow key={m.id} m={m} st={st} busy={busy || !idle} onGet={() => getModel(m)} onRemove={() => void removeModel(m)} />)}
          {!summary?.installed && <div className="text-sm text-muted-foreground">Without a summary model your meetings are saved with the full transcript only.</div>}
        </Card>

        <Card className="flex flex-col gap-3 p-4">
          <b>Settings</b>
          <Label className="flex flex-wrap items-center gap-3 text-sm">Spoken language
            <Select aria-label="Spoken language" value={st.settings.language} disabled={!idle || busy} onChange={(e) => void setSettings({ language: e.target.value })}>
              {LANGUAGES.map(([c, n]) => <option key={c} value={c}>{n}</option>)}
            </Select>
          </Label>
          <Label className="flex flex-wrap items-center gap-3 text-sm">Speech model
            <Select aria-label="Speech model" value={st.settings.asr} disabled={!idle || busy} onChange={(e) => void setSettings({ asr: e.target.value })}>
              {st.models.filter((m) => m.kind === "speech").map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Label>
          <Label className="flex flex-wrap items-center gap-3 text-sm">Summary model
            <Select aria-label="Summary model" value={st.settings.llm} disabled={!idle || busy} onChange={(e) => void setSettings({ llm: e.target.value })}>
              {st.models.filter((m) => m.kind === "summary").map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </Select>
          </Label>
          <VocabularyField value={st.settings.vocabulary} disabled={!idle || busy} onSave={(v) => void setSettings({ vocabulary: v })} />
          <div className="flex items-center gap-3 text-sm">
            <Switch aria-label="Also record the other side of calls" checked={st.settings.system_audio} disabled={!idle || busy} onCheckedChange={(on) => void setSettings({ system_audio: on })} />
            <span><b>Also record the other side of calls</b> (Mac, macOS 14.2 or later). Without this only your microphone is recorded, so with headphones the other people are missing. Lines are labelled Me and Them. macOS asks once to allow "System Audio Recording". New: if a recording does not start or crashes, switch this off and tell me.</span>
          </div>
          <div className="flex items-center gap-3 text-sm">
            <Switch aria-label="Keep the audio" checked={st.settings.keep_audio} disabled={!idle || busy} onCheckedChange={(on) => void setSettings({ keep_audio: on })} />
            <span><b>Keep the audio</b> as a file on this computer. Off by default: a recording is personal data, so keep it only if you need it, and delete it when you don't.</span>
          </div>
          {st.settings.keep_audio && (
            <div className="flex flex-wrap items-center gap-3 pl-1 text-sm">
              <span><b>Delete saved audio after</b> <span className="text-muted-foreground">Only the audio file goes; the note with the transcript stays.</span></span>
              <Select aria-label="Delete saved audio after" className="w-40" value={String(st.settings.audio_days)} disabled={!idle || busy} onChange={(e) => void setSettings({ audio_days: Number(e.target.value) })}>
                <option value="0">Never</option><option value="7">7 days</option><option value="30">30 days</option><option value="90">90 days</option><option value="365">1 year</option>
              </Select>
            </div>
          )}
        </Card>
          </div>
        </details>
      </div>
    </>
  );
}
