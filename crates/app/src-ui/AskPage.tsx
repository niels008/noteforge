// Ask: talk to your notes. The question and the matching passages of your notes go to the language model on
// this computer (the one that writes meeting summaries); nothing leaves it, and the chat is not saved.

import { useEffect, useRef, useState } from "react";
import type { AskSource } from "./bindings/AskSource";
import type { AskTurn } from "./bindings/AskTurn";
import { call, toast } from "./ui";
import { go, openItem } from "./nav";
import { Button } from "./components/ui/button";
import { Card } from "./components/ui/card";
import { Icon } from "./components/ui/icon";
import { PageHeader } from "./components/ui/page-header";
import { Textarea } from "./components/ui/input";

interface Turn extends AskTurn { sources?: AskSource[]; error?: string }

const EXAMPLES = ["What did we decide in the last meeting?", "What are my open action items?", "Summarize what I wrote about the payroll migration."];

/** The answer with [1] [2] turned into buttons that open the note. */
function Answer({ text, sources }: { text: string; sources: AskSource[] }) {
  const open = (id: string) => { go({ page: "notes" }); openItem("note", id); };
  return (
    <div className="whitespace-pre-wrap">
      {text.split(/(\[\d+\])/g).map((part, i) => {
        const m = /^\[(\d+)\]$/.exec(part);
        const src = m ? sources.find((s) => s.n === Number(m[1])) : undefined;
        return src ? <button key={i} className="mx-0.5 rounded bg-muted px-1 text-xs align-baseline hover:underline" title={src.title} onClick={() => open(src.id)}>{src.n}</button> : <span key={i}>{part}</span>;
      })}
    </div>
  );
}

export function AskPage() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState("");
  const [live, setLive] = useState<{ phase: string; answer: string; sources: AskSource[] } | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const end = useRef<HTMLDivElement>(null);
  const busy = live !== null;

  useEffect(() => { call("meet_status").then((s) => setReady(!!s.models.find((m) => m.id === s.settings.llm)?.installed)).catch(() => setReady(null)); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [turns.length, live?.answer]);

  async function send(text: string) {
    const q = text.trim();
    if (!q || busy) return;
    const history: AskTurn[] = turns.filter((t) => !t.error).map((t) => ({ role: t.role, text: t.text }));
    setTurns((t) => [...t, { role: "user", text: q }]);
    setInput("");
    setLive({ phase: "thinking", answer: "", sources: [] });
    try {
      await call("ask_start", { question: q, history });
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

  return (
    <>
      <PageHeader title="Ask" sub="Talk to your notes. Answered on this computer; nothing is sent anywhere and the chat is not saved.">
        {turns.length > 0 && <Button disabled={busy} onClick={() => setTurns([])}>New chat</Button>}
      </PageHeader>
      <div className="flex max-w-3xl flex-col gap-3">
        {ready === false && (
          <Card className="flex flex-wrap items-center gap-3 p-4 text-sm">
            <Icon name="download" /><span className="grow">Asking needs the summary model that writes your meeting notes. Download it once, then it works offline.</span>
            <Button variant="default" onClick={() => go({ page: "meetings" })}>Open Meetings &gt; Models</Button>
          </Card>
        )}
        {turns.length === 0 && !busy && (
          <div className="flex flex-col gap-2">
            <div className="text-sm text-muted-foreground">Try:</div>
            {EXAMPLES.map((e) => <button key={e} className="rounded-lg border border-border p-2 text-left text-sm hover:bg-muted" onClick={() => void send(e)}>{e}</button>)}
          </div>
        )}
        {turns.map((t, i) => t.role === "user"
          ? <div key={i} className="self-end rounded-xl bg-muted px-3 py-2 text-sm">{t.text}</div>
          : (
            <Card key={i} className="flex flex-col gap-2 p-3 text-sm">
              {t.error ? <div role="alert" className="text-destructive">{t.error}</div> : <Answer text={t.text} sources={t.sources ?? []} />}
              {!t.error && t.sources && t.sources.length > 0 && (
                <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">Looked in:
                  {t.sources.map((s) => <button key={s.n} className="rounded border border-border px-1.5 py-0.5 hover:bg-muted" onClick={() => { go({ page: "notes" }); openItem("note", s.id); }}>{s.n} · {s.title}</button>)}
                </div>
              )}
            </Card>
          ))}
        {live && (
          <Card className="flex flex-col gap-2 p-3 text-sm" role="status">
            {live.answer ? <Answer text={live.answer} sources={live.sources} /> : <span className="text-muted-foreground">{live.phase === "thinking" ? "Searching your notes… (the first question loads the model, which takes a few seconds)" : "Writing…"}</span>}
          </Card>
        )}
        <div ref={end} />
        <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
          <Textarea aria-label="Ask your notes" rows={2} className="grow" maxLength={2000} placeholder="Ask about your notes…  (Enter to send, Shift+Enter for a new line)" value={input} disabled={busy}
            onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }} />
          <Button variant="default" type="submit" disabled={busy || !input.trim() || ready === false}>Ask</Button>
        </form>
      </div>
    </>
  );
}
