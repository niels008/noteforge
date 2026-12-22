// The floating meeting widget: a small always-on-top window that appears when a call starts.
// It asks "Record this meeting?", then shows the timer and a notes box while recording, and offers the saved note.
// It runs in its own window, so it talks to the app only through the same commands the main window uses.

import "./devmock"; // browser preview only (?mock)
import { nowLabel } from "./meetingsview";
import "./tailwind.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { MeetPrompt } from "./bindings/MeetPrompt";
import type { MeetStatus } from "./bindings/MeetStatus";
import { Textarea } from "./components/ui/input";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { Toaster } from "./components/ui/sonner";
import { speakerLabel, speakingNow } from "./speaker";
import { call } from "./ui";

const saved = localStorage.getItem("nf.theme2");
document.documentElement.dataset.theme = saved === "ui-dark" || saved === "dark" ? "ui-dark" : "ui";

const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

function Bars({ level }: { level: number }) {
  return (
    <span className="flex h-4 items-end gap-0.5" aria-hidden="true">
      {[0.35, 0.7, 1, 0.6, 0.45].map((k, i) => <i key={i} className="w-0.5 rounded-full bg-destructive transition-[height] duration-150" style={{ height: `${Math.max(14, Math.min(100, level * 160 * k + 14))}%` }} />)}
    </span>
  );
}

function Widget() {
  const [prompt, setPrompt] = useState<MeetPrompt | null>(null);
  const [st, setSt] = useState<MeetStatus | null>(null);
  const [done, setDone] = useState<{ id: string; title: string } | null>(null);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const title = useRef("");          // the meeting's name, remembered from the question
  const eventId = useRef<string | null>(null);
  const quiet = useRef(0);           // polls in a row with nothing to show
  const box = useRef<HTMLDivElement>(null);

  const poll = useCallback(async () => {
    const [p, s] = await Promise.all([call("meet_prompt").catch(() => null), call("meet_status").catch(() => null)]);
    setPrompt(p); setSt(s);
    if (p) { title.current = p.title; eventId.current = p.event_id; }
  }, []);
  useEffect(() => {
    void poll();
    const t = setInterval(() => void poll(), 1000);
    return () => clearInterval(t);
  }, [poll]);

  const phase = st?.phase ?? "idle";
  const recording = phase === "recording" || phase === "starting";
  const working = phase === "transcribing" || phase === "summarizing";
  const speaker = recording && st ? speakingNow(st.lines, Number(st.elapsed_ms)) : null;
  const view = done ? "done" : recording ? "recording" : working ? "working" : prompt ? "prompt" : "none";

  // The window fits its content, and hides itself when there is nothing to show any more.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => void call("widget_resize", { height: Math.ceil(el.getBoundingClientRect().height) }).catch(() => {});
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useEffect(() => {
    quiet.current = view === "none" && st ? quiet.current + 1 : 0;
    if (quiet.current >= 2) void call("widget_hide").catch(() => {});
  }, [view, st]);
  useEffect(() => {
    if (view !== "done") return;
    const t = setTimeout(() => { setDone(null); void call("widget_hide").catch(() => {}); }, 15000);
    return () => clearTimeout(t);
  }, [view]);

  const close = () => { setDone(null); void call("widget_hide").catch(() => {}); };
  const dismiss = () => { void call("meet_prompt_dismiss").catch(() => {}); setPrompt(null); close(); };
  const record = async () => {
    setBusy(true);
    try { await call("meet_start", { startedLabel: nowLabel(), eventId: eventId.current }); await poll(); } catch { /* call() showed why */ } finally { setBusy(false); }
  };
  const stop = async () => {
    setBusy(true);
    try {
      const n = await call("meet_stop", { title: title.current, notes });
      setNotes("");
      setDone({ id: n.id, title: n.title });
    } catch { /* call() showed why */ } finally { setBusy(false); }
  };
  const pauseOrResume = async () => {
    setBusy(true);
    try { await call(st?.paused ? "meet_resume" : "meet_pause"); await poll(); } catch { /* call() showed why */ } finally { setBusy(false); }
  };
  // A picture of the screen (for example a shared slide) goes into your notes. It needs the Screen Recording permission.
  const snapshot = async () => {
    setBusy(true);
    try {
      const saved = await call("meet_snapshot");
      setNotes((n) => `${n}${n && !n.endsWith("\n") ? "\n" : ""}![[${saved}]]\n`);
    } catch (e) { if (String(e).includes("Screen Recording")) void call("permission_open_settings", { kind: "screen-recording" }).catch(() => {}); } finally { setBusy(false); }
  };
  const openApp = (id: string | null) => { void call("widget_open", { id }).catch(() => {}); if (id) close(); };

  return (
    <div ref={box} className="flex w-full flex-col gap-3 p-4" role="region" aria-label="Meeting">
      <div className="flex items-center gap-2" data-tauri-drag-region>
        <span className="inline-flex size-7 items-center justify-center rounded-full bg-muted" data-tauri-drag-region><Icon name="mic" className="size-4" /></span>
        <div className="min-w-0 grow" data-tauri-drag-region>
          <div className="truncate text-sm font-semibold" data-tauri-drag-region>{view === "done" ? "Meeting saved" : title.current || (view === "prompt" ? "A call started" : "Meeting")}</div>
          {view === "prompt" && <div className="truncate text-xs text-muted-foreground" data-tauri-drag-region>{prompt?.customer ? `Looks like a call with ${prompt.customer}` : prompt?.kind === "event" ? "Has started" : "Your microphone is in use"}</div>}
          {recording && <div className="flex items-center gap-2 text-xs text-muted-foreground" data-tauri-drag-region><span className={"size-2 rounded-full " + (st?.paused ? "bg-muted-foreground" : "animate-pulse bg-destructive")} /><span className="tabular-nums">{clock(Number(st?.elapsed_ms ?? 0))}</span>{st?.paused ? <span>Paused</span> : <Bars level={st?.level ?? 0} />}{speaker && <span className="rounded-full bg-muted px-2 py-0.5 text-foreground" aria-live="polite">{speakerLabel(speaker)}</span>}</div>}
          {working && <div className="text-xs text-muted-foreground">{phase === "transcribing" ? "Transcribing…" : "Writing the summary…"}</div>}
        </div>
        {(view === "prompt" || view === "done") && <Button variant="ghost" size="icon" className="size-7" aria-label="Close" onClick={view === "prompt" ? dismiss : close}><Icon name="x" className="size-4" /></Button>}
      </div>

      {view === "prompt" && (
        <>
          <p className="text-xs text-muted-foreground">Record it? It is transcribed and summarized on this computer.</p>
          <div className="flex flex-wrap justify-end gap-2">
            {prompt?.meet_url && <Button size="sm" onClick={() => void call("open_external", { url: prompt.meet_url ?? "" }).catch(() => {})}>Join Meet</Button>}
            <Button size="sm" onClick={dismiss}>Not now</Button>
            <Button size="sm" variant="default" disabled={busy} onClick={() => void record()}><Icon name="mic" className="size-3.5" />Record</Button>
          </div>
        </>
      )}

      {recording && (
        <>
          <Textarea className="min-h-20 resize-none text-sm" placeholder="Jot down notes…" aria-label="Your notes" value={notes} onChange={(e) => setNotes(e.target.value)} />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex gap-1">
              <Button size="sm" variant="ghost" title="Open Noteforge" aria-label="Open Noteforge" onClick={() => openApp(null)}>Open</Button>
              <Button size="sm" variant="ghost" disabled={busy} title="Add a picture of your screen to the notes" onClick={() => void snapshot()}><Icon name="image" className="size-3.5" />Snapshot</Button>
            </div>
            <Button size="sm" disabled={busy || phase === "starting"} onClick={() => void pauseOrResume()}><Icon name={st?.paused ? "play" : "pause"} className="size-3.5" />{st?.paused ? "Resume" : "Pause"}</Button>
            <Button size="sm" variant="destructive" disabled={busy || phase === "starting"} onClick={() => void stop()}><Icon name="x" className="size-3.5" />Stop and save</Button>
          </div>
        </>
      )}

      {view === "done" && (
        <div className="flex items-center justify-between gap-2">
          <span className="truncate text-xs text-muted-foreground">“{done?.title}”</span>
          <Button size="sm" variant="default" onClick={() => openApp(done?.id ?? null)}>Open note</Button>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("widget-root")!).render(<><Toaster /><Widget /></>);
