// "Tasks from this note": the to-dos written in a note (and, on request, ones the local model finds in the text)
// as a list you tick, then they become tasks that link back to the note.

import { useEffect, useState } from "react";
import { call, toast } from "./ui";
import { S, reload } from "./store";
import { addLink } from "./tasklinks";
import { createTaskFromText } from "./tasks";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";

interface Cand { text: string; on: boolean; existing: boolean }
let open: ((id: string, title: string) => void) | null = null;

/** Shows the picker for a note. */
export function openTaskPicker(id: string, title: string) { open?.(id, title); }

const sameTask = (text: string) => S.tasks.some((t) => t.title.trim().toLowerCase() === text.trim().toLowerCase());

export function TaskPickerHost() {
  const [note, setNote] = useState<{ id: string; title: string } | null>(null);
  const [cands, setCands] = useState<Cand[]>([]);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);

  useEffect(() => {
    open = (id, title) => {
      setNote({ id, title }); setCands([]); setAsked(false); setBusy(true);
      call("note_tasks", { id }).then((l) => setCands(l.map((text) => ({ text, on: !sameTask(text), existing: sameTask(text) })))).catch(() => {}).finally(() => setBusy(false));
    };
    return () => { open = null; };
  }, []);
  useEffect(() => {
    if (!note) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") setNote(null); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [note]);
  if (!note) return null;

  async function findMore() {
    if (!note) return;
    setBusy(true); setAsked(true);
    try {
      const more = await call("note_tasks_ai", { id: note.id });
      setCands((cur) => [...cur, ...more.filter((m) => !cur.some((c) => c.text.toLowerCase() === m.toLowerCase())).map((text) => ({ text, on: !sameTask(text), existing: sameTask(text) }))]);
    } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  }
  async function add() {
    if (!note) return;
    const picked = cands.filter((c) => c.on && c.text.trim());
    setBusy(true);
    try {
      for (const c of picked) await createTaskFromText(c.text, { notes: addLink("", note.title) });
      await reload();
      toast(`${picked.length} task${picked.length === 1 ? "" : "s"} added`);
      setNote(null);
    } catch (e) { toast(String(e), true); } finally { setBusy(false); }
  }
  const count = cands.filter((c) => c.on && c.text.trim()).length;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onMouseDown={(e) => { if (e.target === e.currentTarget) setNote(null); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="tp-title" className="flex max-h-[80vh] w-[34rem] max-w-[92vw] flex-col gap-3 rounded-xl border border-border bg-background p-4 shadow-lg">
        <b id="tp-title">Tasks from “{note.title}”</b>
        <div className="min-h-0 grow overflow-y-auto">
          {cands.length === 0 && <div className="text-sm text-muted-foreground">{busy ? "Looking…" : asked ? "No more tasks found." : "No to-dos are written in this note. You can ask the local model to look for tasks in the text."}</div>}
          {cands.map((c, i) => (
            <label key={i} className="flex items-center gap-2 py-1 text-sm">
              <input type="checkbox" checked={c.on} onChange={(e) => setCands((l) => l.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
              <Input aria-label={`Task ${i + 1}`} className="grow" value={c.text} maxLength={300} onChange={(e) => setCands((l) => l.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
              {c.existing && <span className="shrink-0 text-xs text-muted-foreground">already a task</span>}
            </label>
          ))}
        </div>
        <div className="text-xs text-muted-foreground">Dates like “friday 16:00”, “#tag” and “!high” in a line are understood. Each task links back to this note.</div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button disabled={busy || asked} title="Uses the model on this computer; the first time takes a few seconds" onClick={() => void findMore()}>Find more with AI</Button>
          <Button onClick={() => setNote(null)}>Cancel</Button>
          <Button variant="default" disabled={busy || count === 0} onClick={() => void add()}>{count > 0 ? `Add ${count} task${count === 1 ? "" : "s"}` : "Add"}</Button>
        </div>
      </div>
    </div>
  );
}
