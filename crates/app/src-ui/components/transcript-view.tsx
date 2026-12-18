// The Transcript view of a meeting note, like Granola's: chat bubbles per speaker, minutes in the left gutter,
// a search box and a copy button. Read-only; it is the same text as under "## Transcript" in the note.

import { useMemo, useState } from "react";
import { minuteLabel, parseTranscript, turns } from "../transcript";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";
import { cn } from "./ui/cn";

export function TranscriptView({ body, onCopied }: { body: string; onCopied: () => void }) {
  const [q, setQ] = useState("");
  const [find, setFind] = useState(false);
  const all = useMemo(() => turns(parseTranscript(body)), [body]);
  const needle = q.trim().toLowerCase();
  const shown = needle ? all.filter((t) => t.lines.some((l) => l.toLowerCase().includes(needle))) : all;
  const copy = () => {
    const text = all.map((t) => `${minuteLabel(t.start)} ${t.who === "me" ? "Me" : t.who === "them" ? "Others" : "Speaker"}: ${t.lines.join(" ")}`).join("\n");
    void navigator.clipboard.writeText(text).then(onCopied);
  };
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
            <div key={i} className={cn("flex gap-3 py-1.5", t.who === "me" && "flex-row")}>
              <span className="w-10 flex-none pt-2 text-right text-xs text-muted-foreground tabular-nums">{showMinute ? minuteLabel(t.start) : ""}</span>
              <div className="flex max-w-[80%] flex-col gap-0.5">
                <span className="px-1 text-xs text-muted-foreground">{t.who === "me" ? "You" : t.who === "them" ? "Others" : "Speaker"}</span>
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
