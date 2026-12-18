// "Tasks from this note": the to-dos written in a note (and, on request, ones the local model finds in the text)
// as a list you tick, then they become tasks that link back to the note.

import { useEffect, useState } from "react";
import { call, setDialogOpen, toast } from "./ui";
import { S, reload } from "./store";
import { addLink } from "./tasklinks";
import { createTaskFromText } from "./tasks";
import { Button } from "./components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "./components/ui/dialog";
import { Input } from "./components/ui/input";
import { Checkbox } from "./components/ui/checkbox";
import { Label } from "./components/ui/label";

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
  useEffect(() => { setDialogOpen(!!note); return () => setDialogOpen(false); }, [note]);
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
    <Dialog open onOpenChange={(o) => { if (!o) setNote(null); }}>
      <DialogContent className="w-[34rem]" closeLabel="Close">
        <DialogTitle>Tasks from “{note.title}”</DialogTitle>
        <div className="min-h-0 grow overflow-y-auto">
          {cands.length === 0 && <div className="text-sm text-muted-foreground">{busy ? "Looking…" : asked ? "No more tasks found." : "No to-dos are written in this note. You can ask the local model to look for tasks in the text."}</div>}
          {cands.map((c, i) => (
            <Label key={i} className="flex items-center gap-2 py-1 text-sm">
              <Checkbox aria-label={`Include task ${i + 1}`} checked={c.on} onCheckedChange={(on) => setCands((l) => l.map((x, j) => (j === i ? { ...x, on } : x)))} />
              <Input aria-label={`Task ${i + 1}`} className="grow" value={c.text} maxLength={300} onChange={(e) => setCands((l) => l.map((x, j) => (j === i ? { ...x, text: e.target.value } : x)))} />
              {c.existing && <span className="shrink-0 text-xs text-muted-foreground">already a task</span>}
            </Label>
          ))}
        </div>
        <div className="text-xs text-muted-foreground">Dates like “friday 16:00”, “#tag” and “!high” in a line are understood. Each task links back to this note.</div>
        <DialogFooter>
          <Button disabled={busy || asked} title="Uses the model on this computer; the first time takes a few seconds" onClick={() => void findMore()}>Find more with AI</Button>
          <Button onClick={() => setNote(null)}>Cancel</Button>
          <Button variant="default" disabled={busy || count === 0} onClick={() => void add()}>{count > 0 ? `Add ${count} task${count === 1 ? "" : "s"}` : "Add"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
