// A note linked from a task, shown inside the task (or subtask) and editable there with the same editor as the Notes page.
// Changes are saved to the note itself, so it is the same text you see under Notes.

import { useEffect, useRef, useState } from "react";
import type { LinkRef, NoteView } from "../api";
import { openItem } from "../nav";
import { call, toast } from "../ui";
import { RichText } from "./rich-text";
import { useAutosave } from "./use-autosave";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

export function LinkedNote({ id, names }: { id: string; names: LinkRef[] }) {
  const [note, setNote] = useState<NoteView | null>(null);
  const [body, setBody] = useState("");
  const [open, setOpen] = useState(true);
  const latest = useRef({ note, body });
  latest.current = { note, body };

  useEffect(() => {
    let stale = false;
    setNote(null);
    call("get_note", { id }).then((n) => { if (!stale) { setNote(n); setBody(n.body); } }).catch((e) => toast(String(e)));
    return () => { stale = true; };
  }, [id]);

  const text = useAutosave(async () => {
    const { note: n, body: b } = latest.current;
    if (!n || n.trashed) return;
    try { await call("update_note", { id: n.id, title: n.title, body: b, pinned: n.pinned }); } catch (e) { toast(String(e)); }
  });

  if (!note) return null;
  return (
    <div className="mt-2 overflow-hidden rounded-md border border-border bg-card" data-linked-note={id}>
      <div className="flex items-center gap-1 px-2 py-1.5">
        <button type="button" className="flex min-w-0 grow items-center gap-1.5 border-0 bg-transparent p-0 text-left text-sm font-medium" aria-expanded={open} onClick={() => setOpen(!open)}>
          <Icon name={open ? "chevron-down" : "chevron-right"} className="size-3.5 shrink-0" />
          <Icon name="file-text" className="size-3.5 shrink-0" />
          <span className="truncate">{note.title || "Untitled"}</span>
        </button>
        <Button variant="ghost" size="sm" title="Open this note" onClick={() => { text.flush(); openItem("note", note.id); }}>Open note</Button>
      </div>
      {open && (
        note.trashed
          ? <p className="px-3 pb-3 text-sm text-muted-foreground">This note is in the trash.</p>
          : <RichText className="rounded-none border-0 border-t" label={`Note ${note.title}`} placeholder="Write in this note…" value={body} noteNames={names} onChange={(v) => { setBody(v); text.schedule(); }} onBlur={text.flush} />
      )}
    </div>
  );
}
