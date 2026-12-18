// The Transcript view of a meeting note: chat bubbles per speaker, minutes in the left gutter,
// a search box and a copy button. Read-only; it is the same text as under "## Transcript" in the note.

import { useMemo, useState } from "react";
import { ask } from "../ui";
import { minuteLabel, parseTranscript, turns } from "../transcript";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";
import { cn } from "./ui/cn";

const KEY = (id: string) => `nf.speakers.${id}`;
type Names = { me?: string; them?: string };
const loadNames = (id: string): Names => { try { return JSON.parse(localStorage.getItem(KEY(id)) ?? "{}") as Names; } catch { return {}; } };

export function TranscriptView({ body, noteId, highlight, onCopied }: { body: string; noteId: string; highlight?: string; onCopied: () => void }) {
  const [names, setNames] = useState<Names>(() => loadNames(noteId));
  const label = (w: "me" | "them" | null) => (w === "me" ? names.me || "You" : w === "them" ? names.them || "Others" : "Speaker");
  async function rename(w: "me" | "them") {
    const v = await ask({ title: w === "me" ? "Your name in this transcript" : "Name of the other speaker(s)", value: names[w] ?? "", ok: "Save" });
    if (v === null) return;
    const next = { ...names, [w]: v.trim() || undefined };
    setNames(next);
    try { localStorage.setItem(KEY(noteId), JSON.stringify(next)); } catch { /* not saved */ }
  }
  const [q, setQ] = useState("");
  const [find, setFind] = useState(false);
  const all = useMemo(() => turns(parseTranscript(body)), [body]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? all.filter((t) => t.lines.some((l) => l.toLowerCase().includes(needle))) : all;
  const copy = () => {
    const text = all.map((t) => `${minuteLabel(t.start)} ${label(t.who)}: ${t.lines.join(" ")}`).join("\n");
    void navigator.clipboard.writeText(text).then(onCopied);
  };
  const hl = highlight?.trim().toLowerCase().slice(0, 50);
  const hit = hl ? shown.findIndex((t) => t.lines.join(" ").toLowerCase().includes(hl)) : -1;
  let lastMinute = -1;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center gap-2">
        {find && <Input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search the transcript" aria-label="Search the transcript" className="h-8" />}
        <span className="grow" />
        <Button variant="ghost" size="icon" className="size-8" aria-label="Search the transcript" aria-pressed={find} onClick={() => { setFind(!find); setQ(""); }}><Icon name="search" className="size-4" /></Button>
        <Button variant="ghost" size="icon" className="size-8" aria-label="Copy the transcript" onClick={copy}><Icon name="copy" className="size-4" /></Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pr-1">
        {shown.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">{all.length ? "No match." : "No transcript yet."}</p>}
        {shown.map((t, i) => {
          const minute = Math.floor(t.start / 60);
          const showMinute = minute !== lastMinute;
          lastMinute = minute;
          return (
            <div key={i} ref={i === hit ? (el) => el?.scrollIntoView({ block: "center" }) : undefined} className={cn("flex gap-3 rounded-lg py-1.5", i === hit && "bg-amber-200/20 ring-1 ring-amber-400/50")}>
              <span className="w-10 flex-none pt-2 text-right text-xs text-muted-foreground tabular-nums">{showMinute ? minuteLabel(t.start) : ""}</span>
              <div className="flex max-w-[80%] flex-col gap-0.5">
                {t.who ? <button type="button" title="Rename this speaker" className="w-fit cursor-pointer border-0 bg-transparent px-1 text-xs text-muted-foreground hover:text-foreground hover:underline" onClick={() => void rename(t.who as "me" | "them")}>{label(t.who)}</button> : <span className="px-1 text-xs text-muted-foreground">Speaker</span>}
                <div className={cn("rounded-2xl px-3 py-2 text-sm leading-relaxed", t.who === "me" ? "bg-emerald-100 text-emerald-950 dark:bg-emerald-900/40 dark:text-emerald-50" : t.who === "them" ? "bg-sky-100 text-sky-950 dark:bg-sky-900/40 dark:text-sky-50" : "bg-muted")}>
                  {t.lines.join(" ")}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
