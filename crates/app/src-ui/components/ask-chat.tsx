// The chat itself, used by the Ask page (all your notes) and by "Ask AI" on a single meeting or note.
// The question and the matching passages go to the language model on this computer; nothing leaves it and the chat is not saved.

import { useEffect, useRef, useState } from "react";
import type { AskSource } from "../bindings/AskSource";
import type { AskTurn } from "../bindings/AskTurn";
import type { AskFocus } from "../bindings/AskFocus";
import { parseBlocks, type Inline } from "../answertext";
import { parseReply, draftTitle, withFallbackDraft } from "../proposals";
import { applyDraft, restoreBody } from "../notes";
import { reload } from "../store";
import { ask as confirmAsk, call, toast } from "../ui";
import { go, nav, openItem } from "../nav";
import { handOff, summarizeSteps, takeHandOff } from "../transfer";
import { Button, Chip } from "./ui/button";
import { Card } from "./ui/card";
import { Icon } from "./ui/icon";

interface Turn extends AskTurn { sources?: AskSource[]; error?: string; /** The question this answers (assistant only). */ q?: string; /** What was open when this was asked (assistant only): drafts apply to that note. */ focus?: AskFocus | null; /** What Claude looked up in your notes while answering. */ steps?: string[] }

/** The answer as readable text: paragraphs, lists, bold and code, with [1] [2] turned into buttons that open the note. */
function Answer({ text, sources, onOpen }: { text: string; sources: AskSource[]; onOpen?: () => void }) {
  const open = (id: string) => { onOpen?.(); openSource(id); };
  const inline = (parts: Inline[]) => parts.map((p, i) => {
    switch (p.t) {
      case "b": return <strong key={i} className="font-semibold">{p.v}</strong>;
      case "i": return <em key={i}>{p.v}</em>;
      case "code": return <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.88em]">{p.v}</code>;
      case "cite": {
        const src = sources.find((s) => s.n === p.n);
        return src ? <Chip key={i} className="mx-0.5 h-5 px-1 align-baseline" title={src.title} onClick={() => open(src.id)}>{src.n}</Chip> : <span key={i}>[{p.n}]</span>;
      }
      default: return <span key={i}>{p.v}</span>;
    }
  });
  return (
    <div className="flex flex-col gap-2.5 leading-relaxed [&_ol]:my-0 [&_ol]:pl-0 [&_ul]:pl-0 [&_p]:my-0 [&_pre]:my-0 [&_ul]:my-0">
      {parseBlocks(text).map((b, i) => {
        switch (b.t) {
          case "h": return <div key={i} className="mt-1 font-semibold">{inline(b.inline)}</div>;
          case "ul": return <ul key={i} className="ml-5 flex list-disc flex-col gap-1.5 marker:text-muted-foreground">{b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ul>;
          case "ol": return <ol key={i} className="ml-5 flex list-decimal flex-col gap-1.5 marker:text-muted-foreground">{b.items.map((it, j) => <li key={j}>{inline(it)}</li>)}</ol>;
          case "code": return <pre key={i} className="overflow-x-auto rounded-lg bg-muted p-3 font-mono text-[13px] leading-snug">{b.v}</pre>;
          default: return <p key={i}>{b.lines.map((l, j) => <span key={j}>{j > 0 && <br />}{inline(l)}</span>)}</p>;
        }
      })}
    </div>
  );
}

/** What Claude looked up in your notes while answering, so it is clear where it is and what it used. */
function Steps({ steps, done = false }: { steps: string[]; done?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground" aria-label="What Claude looked up">
      <Icon name="search" className="size-3.5" />{done ? "Claude looked up:" : "Looking up:"}
      {summarizeSteps(steps).map((t, i) => <span key={i} className="rounded-md bg-muted px-1.5 py-0.5">{t}</span>)}
    </div>
  );
}

/** The chat's state and actions, shared by the compact chat and the full-page agent view. */
function useAskChat(noteId: string | null, initial?: string, getFocus?: () => AskFocus | null, adopt = false) {
  const [turns, setTurns] = useState<Turn[]>(() => (adopt ? takeHandOff() : null) ?? []); // the Ask page picks up a chat handed over by the assistant
  const [input, setInput] = useState("");
  const [live, setLive] = useState<{ phase: string; answer: string; sources: AskSource[]; steps: string[] } | null>(null);
  const [ready, setReady] = useState<boolean | null>(null);
  const [looks, setLooks] = useState(false); // Claude Code may look things up itself
  const [cloud, setCloud] = useState(false); // Claude answers (and the passages are sent to Anthropic)
  const end = useRef<HTMLDivElement>(null);
  const busy = live !== null;

  useEffect(() => {
    call("claude_status").then((c) => { setCloud(c.enabled); setLooks(c.enabled && c.engine === "cli" && c.lookup); }).catch(() => {});
    call("meet_status").then((s) => setReady(!!s.models.find((m) => m.id === s.settings.llm)?.installed)).catch(() => setReady(null));
  }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [turns.length, live?.answer]);

  async function send(text: string, base: Turn[] = turns) {
    const q = text.trim();
    if (!q || busy) return;
    const history: AskTurn[] = base.filter((t) => !t.error).map((t) => ({ role: t.role, text: t.text }));
    setTurns((t) => [...t, { role: "user", text: q }]);
    setInput("");
    setLive({ phase: "thinking", answer: "", sources: [], steps: [] });
    try {
      const focus = getFocus?.() ?? null;
      await call("ask_start", { question: q, history, note: noteId, focus });
      for (;;) {
        await new Promise((r) => setTimeout(r, 350));
        const s = await call("ask_status");
        if (s.phase !== "idle") { setLive({ phase: s.phase, answer: s.answer, sources: s.sources, steps: s.activity }); continue; }
        setTurns((t) => [...t, s.error ? { role: "assistant", text: "", error: s.error } : { role: "assistant", text: s.answer.trim() || "I could not write an answer.", sources: s.sources, focus, q, steps: s.activity }]);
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
  const retry = () => { const last = [...turns].reverse().find((t) => t.role === "user"); if (last) { const base = turns.slice(0, turns.lastIndexOf(last)); setTurns(base); void send(last.text, base); } };
  return { turns, setTurns, input, setInput, live, ready, cloud, looks, end, busy, send, retry };
}

/** `noteId` limits the answers to that one note (a meeting); without it the chat looks through all notes. */
export function AskChat({ noteId = null, examples, placeholder, onOpen, initial, home = false }: { noteId?: string | null; examples: string[]; placeholder: string; onOpen?: () => void; initial?: string; home?: boolean }) {
  const { turns, setTurns, input, setInput, live, ready, cloud, end, busy, send, retry } = useAskChat(noteId, initial);
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = box.current; if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 200) + "px"; } }, [input]);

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
                {t.sources.map((s) => <Chip key={s.n} onClick={() => { onOpen?.(); openSource(s.id); }}>{s.n} · {s.title}</Chip>)}
              </div>
            )}
          </Card>
        ))}
      {live && (
        <Card className="flex flex-col gap-2 p-3 text-sm" role="status">
          {live.answer ? <Answer text={live.answer} sources={live.sources} onOpen={onOpen} /> : <span className="text-muted-foreground">{live.phase === "thinking" ? "Reading… (the first question loads the model, which takes a few seconds)" : live.steps.length ? summarizeSteps(live.steps).join(" · ") + "…" : "Writing…"}</span>}
        </Card>
      )}
      {cloud && turns.length > 0 && <div className="text-xs text-muted-foreground">Answered by Claude. Your question and the matching passages (personal details masked) were sent to Anthropic. Turn this off in Settings.</div>}
      <div ref={end} />
      <form className="flex items-end gap-2 rounded-3xl border border-border bg-muted/50 p-2 pl-4 shadow-xs focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30" onSubmit={(e) => { e.preventDefault(); void send(input); }}>
        <textarea ref={box} aria-label={noteId ? "Ask about this note" : "Ask your notes"} rows={1} maxLength={2000} disabled={busy}
          className="max-h-[200px] min-h-9 grow resize-none self-center border-0 bg-transparent py-1.5 text-[15px] text-foreground outline-none composer-input placeholder:text-muted-foreground"
          placeholder={turns.length > 0 ? "Reply, or tell it what was wrong…" : placeholder} value={input}
          onChange={(e) => setInput(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }} />
        {turns.length > 0 && <Button variant="ghost" size="icon" type="button" className="size-9 rounded-full text-muted-foreground" aria-label="Try again" title="Try again" disabled={busy} onClick={retry}><Icon name="refresh-cw" className="size-4" /></Button>}
        {turns.length > 0 && <Button variant="ghost" size="icon" type="button" className="size-9 rounded-full text-muted-foreground" aria-label="New chat" title="New chat" disabled={busy} onClick={() => setTurns([])}><Icon name="square-pen" className="size-4" /></Button>}
        <Button variant="default" type="submit" size="icon" className="size-9 rounded-full" aria-label="Ask" disabled={busy || !input.trim() || (ready === false && !cloud)}><Icon name="arrow-up" className="size-4" /></Button>
      </form>
    </div>
  );
}

// ---- the full-page "agent" view --------------------------------------------------------------------------------------------
// A centred conversation: a greeting and starter cards when empty, then your messages on the right and the answers on the left
// with their sources and actions, and one large composer that stays at the bottom.

/** What a source chip opens: the task list, a Jira issue (in Jira), or a note. */
function openSource(id: string): void {
  if (id === "@tasks") go({ page: "tasks" });
  else if (id.startsWith("j:")) void call("jira_open", { id }).catch((e) => toast(String(e), true));
  else if (id.startsWith("c:")) void call("confluence_open", { id }).catch((e) => toast(String(e), true));
  else { go({ page: "notes" }); openItem("note", id); }
}

const STARTERS = [["file-text", "What did we decide in the last meeting?"], ["square-check-big", "What are my open action items?"], ["lightbulb", "Summarize what I wrote about the payroll migration."]] as const;

function Avatar({ cloud }: { cloud: boolean }) {
  return <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" title={cloud ? "Claude" : "On this computer"}><Icon name="sparkles" className="size-4" /></span>;
}

/** What the assistant may suggest from a reply: text for the open note and tasks. Nothing happens until a button is pressed. */
function Proposals({ text, question, focus, sources, onOpen, onRefine }: { text: string; question: string; focus?: AskFocus | null; sources: AskSource[]; onOpen: (id: string) => void; onRefine: (q: string) => void }) {
  const r = withFallbackDraft(parseReply(text), question);
  const [undo, setUndo] = useState<Record<string, { id: string; before: string } | "done">>({});
  const noteId = focus?.id ?? null;
  const [done, setDone] = useState<string[]>([]);
  const mark = (k: string) => setDone((d) => [...d, k]);
  const run = async (key: string, f: () => Promise<unknown>, ok: string) => { try { await f(); mark(key); toast(ok); } catch (e) { toast(String(e), true); } };
  const newNote = (d: string) => run("new:" + d, async () => {
    const n = await call("create_note", { book: null, tag: null, status: null });
    const id = await call("update_note", { id: n.id, title: draftTitle(d, "New note"), body: d + "\n", pinned: false });
    await reload(); onOpen(id);
  }, "Note created");
  const addTask = (t: { title: string; due: string | null }) => run("task:" + t.title, async () => {
    await call("create_task", { input: { title: t.title, notes: focus?.id ? `From [[${focus.title}]]` : "", status: "todo", priority: 0, due: t.due, time: null, parent: null, book: null, tags: [] } });
    await reload();
  }, "Task created");
  return (
    <>
      {r.prose && <div className="text-[15px] leading-relaxed"><Answer text={r.prose} sources={sources} /></div>}
      {r.drafts.map((d, i) => (
        <Card key={i} className="flex flex-col gap-2 p-3">
          <div className="max-h-72 overflow-y-auto whitespace-pre-wrap text-sm leading-relaxed">{d}</div>
          <div className="flex flex-wrap gap-1.5">
            {noteId && <Button size="sm" disabled={done.includes("end:" + i)} onClick={() => void run("end:" + i, async () => { const b = await applyDraft("append", d, noteId); setUndo((u) => ({ ...u, [i]: b })); }, "Added to the note")}><Icon name="plus" className="size-3.5" />Add to note</Button>}
            {noteId && <Button size="sm" disabled={done.includes("rep:" + i)} onClick={() => void (async () => { if (await confirmAsk({ title: "Replace the whole note?", text: "The note's text is replaced by this draft. You can still undo in the note with Cmd/Ctrl+Z only until you leave it.", ok: "Replace", danger: true })) await run("rep:" + i, async () => { const b = await applyDraft("replace", d, noteId); setUndo((u) => ({ ...u, [i]: b })); }, "Note replaced"); })()}>Replace note</Button>}
            <Button size="sm" disabled={done.includes("new:" + d)} onClick={() => void newNote(d)}><Icon name="file-text" className="size-3.5" />New note</Button>
            <Button size="sm" onClick={() => void navigator.clipboard.writeText(d).then(() => toast("Copied"))}><Icon name="copy" className="size-3.5" />Copy</Button>
            {typeof undo[i] === "object" && <Button size="sm" variant="ghost" onClick={() => { const u = undo[i] as { id: string; before: string }; void restoreBody(u.id, u.before).then(() => { setUndo((x) => ({ ...x, [i]: "done" })); setDone((dn) => dn.filter((k) => !k.endsWith(":" + i))); toast("Undone"); }).catch((e) => toast(String(e), true)); }}><Icon name="undo-2" className="size-3.5" />Undo</Button>}
          </div>
          <div className="flex flex-wrap gap-1 text-xs text-muted-foreground">Change it:
            {["Make that shorter", "Make that more formal", "Translate that to Dutch"].map((q) => <Chip key={q} onClick={() => onRefine(q)}>{q.replace("Make that ", "").replace("Translate that to Dutch", "In Dutch")}</Chip>)}
          </div>
        </Card>
      ))}
      {r.tasks.length > 0 && (
        <Card className="flex flex-col gap-1 p-2">
          <div className="px-1 text-xs text-muted-foreground">Suggested tasks (nothing is created until you press Create)</div>
          {r.tasks.map((t) => (
            <div key={t.title} className="flex items-center gap-2 rounded-md px-1 py-1 text-sm">
              <Icon name="square-check-big" className="size-4 shrink-0 text-muted-foreground" />
              <span className="grow">{t.title}{t.due && <span className="ml-2 text-xs text-muted-foreground">{t.due}</span>}</span>
              <Button size="sm" disabled={done.includes("task:" + t.title)} onClick={() => void addTask(t)}>{done.includes("task:" + t.title) ? "Created" : "Create"}</Button>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

export function AgentChat({ examples: _examples, compact = false, getFocus, starters, focusLabel, onOpen }: { examples?: string[]; compact?: boolean; getFocus?: () => AskFocus | null; starters?: readonly (readonly [string, string])[]; focusLabel?: string; onOpen?: (id: string) => void }) {
  const { turns, setTurns, input, setInput, live, ready, cloud, looks, end, busy, send, retry } = useAskChat(null, undefined, getFocus, !getFocus);
  const cards = starters ?? STARTERS;
  const assistant = !!getFocus;
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = box.current; if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 200) + "px"; } }, [input]);
  const empty = turns.length === 0 && !busy;
  const name = cloud ? "Claude" : "Noteforge";
  const lastAnswer = turns.length - 1;
  const copy = (text: string) => void navigator.clipboard.writeText(text).then(() => toast("Copied"));
  const open = (id: string) => { if (id !== "@focus") openSource(id); };

  return (
    <div className={"mx-auto flex min-h-full w-full flex-col " + (compact ? "" : "max-w-3xl")}>
      <div className="flex flex-1 flex-col gap-6 pb-6 pt-2">
        {empty && (
          <div className="my-auto flex flex-col items-center gap-6 py-10 text-center">
            <span className="grid size-12 place-items-center rounded-2xl bg-primary text-primary-foreground"><Icon name="sparkles" className="size-6" /></span>
            <div>
              <h1 className={compact ? "text-xl font-semibold tracking-tight" : "text-3xl font-semibold tracking-tight"}>{assistant ? "How can I help?" : "What do you want to know?"}</h1>
              <p className="mt-2 text-muted-foreground">{assistant && focusLabel ? `Looking at: ${focusLabel}. ` : "Ask about your notes, meetings and tasks. "}{cloud ? (looks ? "Claude answers, and may look things up in your notes (read-only)." : "Claude answers, using only the passages found for your question.") : "Answers are written on this computer."}</p>
            </div>
            <div className={"grid w-full gap-2 " + (compact ? "" : "sm:grid-cols-3")}>
              {cards.map(([icon, q]) => (
                <Button key={q} className="h-auto flex-col items-start justify-start gap-2 whitespace-normal p-3 text-left font-normal" disabled={ready === false && !cloud} onClick={() => void send(q)}>
                  <Icon name={icon} className="size-4 text-muted-foreground" /><span>{q}</span>
                </Button>
              ))}
            </div>
            {ready === false && !cloud && (
              <Card className="flex w-full flex-wrap items-center justify-center gap-3 p-3 text-sm">
                <span>Ask needs the summary model once. Download it, then it works offline.</span>
                <Button variant="default" onClick={() => go({ page: "meetings" })}>Open Meetings &gt; Models</Button>
              </Card>
            )}
          </div>
        )}

        {turns.map((t, i) => t.role === "user" ? (
          <div key={i} className="max-w-[85%] self-end rounded-2xl bg-muted px-4 py-2.5 text-[15px] whitespace-pre-wrap">{t.text}</div>
        ) : (
          <div key={i} className="flex gap-3">
            <Avatar cloud={cloud} />
            <div className="flex min-w-0 grow flex-col gap-2">
              <div className="text-sm font-medium">{name}</div>
              {t.error ? <div role="alert" className="text-destructive">{t.error}</div> : assistant ? <Proposals text={t.text} question={t.q ?? ""} focus={t.focus} sources={t.sources ?? []} onRefine={(q) => void send(q)} onOpen={(id) => { onOpen?.(id); go({ page: "notes" }); openItem("note", id); }} /> : <div className="text-[15px] leading-relaxed"><Answer text={t.text} sources={t.sources ?? []} /></div>}
              {!t.error && t.steps && t.steps.length > 0 && <Steps steps={t.steps} done />}
              {!t.error && t.sources && t.sources.length > 0 && (
                <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"><Icon name="book-open" className="size-3.5" />Sources
                  {t.sources.map((s) => <Chip key={s.n} onClick={() => open(s.id)}>{s.n} · {s.title}</Chip>)}
                </div>
              )}
              <div className="flex gap-1">
                {!t.error && <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground" onClick={() => copy(t.text)}><Icon name="copy" className="size-3.5" />Copy</Button>}
                {i === lastAnswer && <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-xs text-muted-foreground" disabled={busy} onClick={retry}><Icon name="refresh-cw" className="size-3.5" />Try again</Button>}
              </div>
            </div>
          </div>
        ))}

        {live && (
          <div className="flex gap-3" role="status">
            <Avatar cloud={cloud} />
            <div className="flex min-w-0 grow flex-col gap-2">
              <div className="text-sm font-medium">{name}</div>
              {live.sources.length > 0 && <div className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground"><Icon name="book-open" className="size-3.5" />Reading {live.sources.map((s) => <Chip key={s.n} onClick={() => open(s.id)}>{s.title}</Chip>)}</div>}
              {live.answer
                ? <div className="text-[15px] leading-relaxed"><Answer text={assistant ? parseReply(live.answer).prose || "Writing…" : live.answer} sources={live.sources} />
                    {assistant && parseReply(live.answer).drafts.map((d, i) => <Card key={i} className="mt-2 max-h-48 overflow-y-auto whitespace-pre-wrap p-3 text-sm opacity-80">{d}</Card>)}</div>
                : <span className="flex items-center gap-2 text-sm text-muted-foreground"><span className="size-2 animate-pulse rounded-full bg-primary" />{live.phase === "thinking" ? (cloud ? "Sending your question to Claude…" : "Searching your notes… (the first question loads the model, which takes a moment)") : cloud ? "Claude is working on it…" : "Writing…"}</span>}
              {live.steps.length > 0 && <Steps steps={live.steps} />}
            </div>
          </div>
        )}
        <div ref={end} />
      </div>

      <div className="sticky bottom-0 -mx-2 bg-card px-2 pb-1 pt-2">
        <form className="flex items-end gap-2 rounded-3xl border border-border bg-muted/50 p-2 pl-4 shadow-xs focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30"
          onSubmit={(e) => { e.preventDefault(); void send(input); }}>
          <textarea ref={box} aria-label="Ask your notes" rows={1} maxLength={2000} autoFocus disabled={busy}
            className="max-h-[200px] min-h-9 grow resize-none self-center border-0 bg-transparent py-1.5 text-[15px] text-foreground outline-none composer-input placeholder:text-muted-foreground"
            placeholder={turns.length > 0 ? "Reply, or tell it what was wrong…" : "Ask about your notes…"} value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void send(input); } }} />
          {assistant && turns.length > 0 && <Button variant="ghost" size="icon" type="button" className="size-9 rounded-full text-muted-foreground" aria-label="Open this chat in Ask" title="Open this chat in Ask (full page)" disabled={busy} onClick={() => { if (nav.route.page !== "ask") handOff(turns.filter((t) => !t.error).map((t) => ({ role: t.role, text: t.text, sources: t.sources, steps: t.steps }))); onOpen?.("@ask"); go({ page: "ask" }); }}><Icon name="maximize-2" className="size-4" /></Button>}
          {turns.length > 0 && <Button variant="ghost" size="icon" type="button" className="size-9 rounded-full text-muted-foreground" aria-label="New chat" title="New chat" disabled={busy} onClick={() => setTurns([])}><Icon name="square-pen" className="size-4" /></Button>}
          <Button variant="default" type="submit" size="icon" className="size-9 rounded-full" aria-label="Ask" disabled={busy || !input.trim() || (ready === false && !cloud)}><Icon name="arrow-up" className="size-4" /></Button>
        </form>
        <div className="mt-1.5 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
          <Icon name={cloud ? "sparkles" : "lock-keyhole"} className="size-3" />
          {cloud ? (looks ? "Claude answers and may look things up in your notes (read-only): what it reads goes to Anthropic, personal details masked." : "Claude answers: your question and the matching passages (personal details masked) go to Anthropic.") : "Answered on this computer. The chat is not saved."}
        </div>
      </div>
    </div>
  );
}
