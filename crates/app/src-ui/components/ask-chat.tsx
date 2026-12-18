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
  const open = (id: string) => { onOpen?.(); go({ page: "notes" }); openItem("note", id); };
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
export function AskChat({ noteId = null, examples, placeholder, onOpen }: { noteId?: string | null; examples: string[]; placeholder: string; onOpen?: () => void }) {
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

  return (
    <div className="flex max-w-3xl flex-col gap-3">
      {ready === false && (
        <Card className="flex flex-wrap items-center gap-3 p-4 text-sm">
          <Icon name="download" /><span className="grow">Asking needs the summary model that writes your meeting notes. Download it once, then it works offline.</span>
          <Button variant="default" onClick={() => { onOpen?.(); go({ page: "meetings" }); }}>Open Meetings &gt; Models</Button>
        </Card>
      )}
      {turns.length === 0 && !busy && (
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
                {t.sources.map((s) => <Chip key={s.n} onClick={() => { onOpen?.(); go({ page: "notes" }); openItem("note", s.id); }}>{s.n} · {s.title}</Chip>)}
              </div>
            )}
          </Card>
        ))}
      {live && (
        <Card className="flex flex-col gap-2 p-3 text-sm" role="status">
          {live.answer ? <Answer text={live.answer} sources={live.sources} onOpen={onOpen} /> : <span className="text-muted-foreground">{live.phase === "thinking" ? "Reading… (the first question loads the model, which takes a few seconds)" : "Writing…"}</span>}
        </Card>
      )}
      <div ref={end} />
      <form className="flex items-end gap-2" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
        <Textarea aria-label={noteId ? "Ask about this note" : "Ask your notes"} rows={2} className="grow" maxLength={2000} placeholder={placeholder} value={input} disabled={busy}
          onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }} />
        <Button variant="default" type="submit" disabled={busy || !input.trim() || ready === false}>Ask</Button>
      </form>
      {turns.length > 0 && <Button className="self-start" disabled={busy} onClick={() => setTurns([])}>New chat</Button>}
    </div>
  );
}
