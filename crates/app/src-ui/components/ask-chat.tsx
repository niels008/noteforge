// The chat itself, used by the Ask page (all your notes) and by "Ask AI" on a single meeting or note.
// The question and the matching passages go to the language model on this computer; nothing leaves it and the chat is not saved.

import { useEffect, useRef, useState } from "react";
import type { AskSource } from "../bindings/AskSource";
import type { AskTurn } from "../bindings/AskTurn";
import { call, toast } from "../ui";
import { go, openItem } from "../nav";
import { Button, Chip } from "./ui/button";
import { Card } from "./ui/card";
import { Icon } from "./ui/icon";
import { Textarea } from "./ui/input";

interface Turn extends AskTurn { sources?: AskSource[]; error?: string }

/** The answer with [1] [2] turned into buttons that open the note. */
function Answer({ text, sources, onOpen }: { text: string; sources: AskSource[]; onOpen?: () => void }) {
  const open = (id: string) => { onOpen?.(); if (id === "@tasks") { go({ page: "tasks" }); return; } go({ page: "notes" }); openItem("note", id); };
  return (
    <div className="whitespace-pre-wrap">
      {text.split(/(\[\d+\])/g).map((part, i) => {
        const m = /^\[(\d+)\]$/.exec(part);
        const src = m ? sources.find((s) => s.n === Number(m[1])) : undefined;
        return src ? <Chip key={i} className="mx-0.5 h-5 px-1 align-baseline" title={src.title} onClick={() => open(src.id)}>{src.n}</Chip> : <span key={i}>{part}</span>;
      })}
    </div>
  );
}

/** `noteId` limits the answers to that one note (a meeting); without it the chat looks through all notes. */
export function AskChat({ noteId = null, examples, placeholder, onOpen, initial, home = false }: { noteId?: string | null; examples: string[]; placeholder: string; onOpen?: () => void; initial?: string; home?: boolean }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [live, setLive] = useState<{ phase: string; answer: string; sources: AskSource[] } | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [cloud, setCloud] = useState(false); // Claude answers (and the passages are sent to Anthropic)
  const end = useRef<HTMLDivElement>(null);
  const busy = live !== null;

  useEffect(() => {
    call("claude_status").then((c) => setCloud(c.enabled)).catch(() => {});
    call("meet_status").then((s) => setReady(!!s.models.find((m) => m.id === s.settings.llm)?.installed)).catch(() => setReady(null));
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [turns.length, live?.answer]);

  async function send(text: string, base: Turn[] = turns) {
    const q = text.trim();
    if (!q || busy) return;
    const history: AskTurn[] = base.filter((t) => !t.error).map((t) => ({ role: t.role, text: t.text }));
    setTurns((t) => [...t, { role: "user", text: q }]);
    setInput("");
    setLive({ phase: "thinking", answer: "", sources: [] });
    try {
      await call("ask_start", { question: q, history, note: noteId });
      for (;;) {
        await new Promise((r) => setTimeout(r, 350));
        const s = await call("ask_status");
        if (s.phase !== "idle") { setLive({ phase: s.phase, answer: s.answer, sources: s.sources }); continue; }
        setTurns((t) => [...t, s.error ? { role: "assistant", text: "", error: s.error } : { role: "assistant", text: s.answer.trim() || "I could not write an answer.", sources: s.sources }]);
        break;
      }
    } catch (e) {
      toast(String(e), true);
    } finally {
      setLive(null);
    }
  }

  const started = useRef(false);
  useEffect(() => { if (initial && !started.current) { started.current = true; void send(initial); } }); // eslint-disable-line react-hooks/exhaustive-deps

  // The start screen: a greeting, one large rounded field, and recipes (ready-made questions) below it.
  if (home && turns.length === 0 && !busy) {
    return (
      <div className="mx-auto mt-[6vh] flex w-full max-w-2xl flex-col gap-5">
        <h2 className="text-3xl font-semibold tracking-tight">Ask anything about your meetings</h2>
        <form className="flex flex-col gap-2 rounded-3xl border border-border bg-muted/50 p-4 shadow-xs focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
          <textarea aria-label="Ask your notes" rows={2} autoFocus maxLength={2000} className="w-full resize-none border-0 bg-transparent text-base text-foreground outline-none placeholder:text-muted-foreground focus-visible:!outline-0" placeholder={placeholder}
            value={input} onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }} />
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs text-muted-foreground"><Icon name="lock-keyhole" className="size-3.5" />{cloud ? "Answered by Claude: sent to Anthropic" : "Answered on this computer"}</span>
            <Button variant="default" type="submit" size="icon" className="size-9 rounded-full" aria-label="Ask" disabled={!input.trim() || (ready === false && !cloud)}><Icon name="arrow-up" className="size-4" /></Button>
          </div>
        </form>
        <div className="flex flex-col gap-2.5">
          <div className="text-sm text-muted-foreground">Recipes</div>
          <div className="flex flex-wrap gap-2">
            {examples.map((e) => <Button key={e} className="h-10 gap-2 rounded-xl px-3 font-normal" onClick={() => void send(e)}><Icon name="slash" className="size-4 opacity-70" />{e}</Button>)}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex max-w-3xl flex-col gap-3">
      {ready === false && !cloud && (
        <Card className="flex flex-wrap items-center gap-3 p-4 text-sm">
          <Icon name="download" /><span className="grow">Asking needs the summary model that writes your meeting notes. Download it once, then it works offline.</span>
          <Button variant="default" onClick={() => { onOpen?.(); go({ page: "meetings" }); }}>Open Meetings &gt; Models</Button>
        </Card>
      )}
      {turns.length === 0 && !busy && examples.length > 0 && (
        <div className="flex flex-col gap-2">
          <div className="text-sm text-muted-foreground">Try:</div>
          {examples.map((e) => <Button key={e} className="h-auto justify-start py-2 text-left font-normal whitespace-normal" onClick={() => void send(e)}>{e}</Button>)}
        </div>
      )}
      {turns.map((t, i) => t.role === "user"
        ? <div key={i} className="self-end rounded-xl bg-muted px-3 py-2 text-sm">{t.text}</div>
        : (
          <Card key={i} className="flex flex-col gap-2 p-3 text-sm">
            {t.error ? <div role="alert" className="text-destructive">{t.error}</div> : <Answer text={t.text} sources={t.sources ?? []} onOpen={onOpen} />}
            {!noteId && !t.error && t.sources && t.sources.length > 0 && (
              <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">Looked in:
                {t.sources.map((s) => <Chip key={s.n} onClick={() => { onOpen?.(); if (s.id === "@tasks") { go({ page: "tasks" }); return; } go({ page: "notes" }); openItem("note", s.id); }}>{s.n} · {s.title}</Chip>)}
              </div>
            )}
          </Card>
        ))}
      {live && (
        <Card className="flex flex-col gap-2 p-3 text-sm" role="status">
          {live.answer ? <Answer text={live.answer} sources={live.sources} onOpen={onOpen} /> : <span className="text-muted-foreground">{live.phase === "thinking" ? "Reading… (the first question loads the model, which takes a few seconds)" : "Writing…"}</span>}
        </Card>
      )}
      {cloud && turns.length > 0 && <div className="text-xs text-muted-foreground">Answered by Claude. Your question and the matching passages (personal details masked) were sent to Anthropic. Turn this off in Settings.</div>}
      <div ref={end} />
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
        <Textarea aria-label={noteId ? "Ask about this note" : "Ask your notes"} rows={2} className="grow" maxLength={2000} placeholder={turns.length > 0 ? "Reply, or tell it what was wrong…" : placeholder} value={input} disabled={busy}
          onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }} />
        <Button variant="default" type="submit" disabled={busy || !input.trim() || (ready === false && !cloud)}>Ask</Button>
      </form>
      {turns.length > 0 && (
        <div className="flex gap-2">
          <Button disabled={busy} onClick={() => { const last = [...turns].reverse().find((t) => t.role === "user"); if (last) { const base = turns.slice(0, turns.lastIndexOf(last)); setTurns(base); void send(last.text, base); } }}>Try again</Button>
          <Button disabled={busy} onClick={() => setTurns([])}>New chat</Button>
        </div>
      )}
    </div>
  );
}
