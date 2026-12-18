// The command palette (Cmd/Ctrl+K): search anything, run commands, or create a task, event or note by typing
// it in plain words ("call Anna friday 16:00 #work !high"). The pieces Quick Add understood are tinted.

import { togglePane } from "./resize";
import { lockApp } from "./lock";
import { Fragment, useEffect, useRef, useState } from "react";
import { go, nav, openItem } from "./nav";
import { createNote, emptyTrash } from "./notes";
import { rank } from "./palette";
import { defaultEnd, parse } from "./quickadd";
import { S, reload } from "./store";
import { createTaskFromText } from "./tasks";
import type { Route } from "./types";
import { call, dialogOpen, toast } from "./ui";
import { MAIN } from "./Sidebar";
import { Dialog, DialogContent, DialogTitle } from "./components/ui/dialog";

/** One line in the palette: a command, a place to go, an item to open, or "create this" for what was typed. */
interface Entry { kind: string; label: string; run: () => unknown; create?: boolean; sub?: string }

// The shell opens and closes the palette through these.
let controller: { open: (prefill: string) => void; close: () => void; isOpen: () => boolean } | null = null;
export const openPalette = (prefill = ""): void => { if (!dialogOpen()) controller?.open(prefill); };
export const closePalette = (): void => controller?.close();
export const paletteOpen = (): boolean => controller?.isOpen() ?? false;

async function ensureTags(names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const n of names) ids.push(await call("create_tag", { name: n }));
  return ids;
}

async function createFrom(text: string): Promise<void> {
  const p = parse(text, S.today);
  if (!p.title) return;
  if (p.kind === "task") {
    const id = await createTaskFromText(text);
    if (id) { if (nav.route.page === "notes") go({ page: "tasks" }); openItem("task", id); }
  } else if (p.kind === "event") {
    if (!p.date) { toast("Say when it is, for example “tomorrow 10:00”", true); return; }
    const tags = await ensureTags(p.tags);
    const id = await call("create_event", { input: { title: p.title, notes: "", date: p.date, start: p.time, end: p.end ?? defaultEnd(p.time), book: null, tags, done: false } });
    await reload();
    openItem("event", id);
  } else {
    const n = await call("create_note", { book: null, tag: null, status: null });
    const id = await call("update_note", { id: n.id, title: p.title, body: "", pinned: false }); // the file is named after the title
    if (p.tags.length) await call("set_note_tags", { id, tags: await ensureTags(p.tags) });
    await reload();
    go({ page: "notes" });
    openItem("note", id);
  }
  toast("Created");
}

function commandEntries(setTheme: (id: "ui" | "ui-dark") => void): Entry[] {
  const goTo = (label: string, route: Route): Entry => ({ kind: "Go to", label, run: () => go(route) });
  return [
    { kind: "Command", label: "New note", run: createNote },
    { kind: "Command", label: "Lock Noteforge (Ctrl/Cmd+L)", run: lockApp },
    ...MAIN.map(([id, label]) => goTo(label, { page: id })),
    goTo("Settings", { page: "settings" }),
    { kind: "Command", label: "Switch to light theme", run: () => setTheme("ui") },
    { kind: "Command", label: "Switch to dark theme", run: () => setTheme("ui-dark") },
    { kind: "Command", label: "Toggle side panel", run: () => document.body.classList.toggle("rail-hidden") },
    { kind: "Command", label: "Toggle sidebar", run: () => { togglePane("side"); } },
    ...(S.side.trash ? [{ kind: "Command", label: "Empty trash", run: emptyTrash }] : []),
    ...S.side.books.map((b) => goTo(`Folder: ${b.name}`, { page: "scope", kind: "book", id: b.id })),
    ...S.side.tags.map((t) => goTo(`Tag: ${t.name}`, { page: "scope", kind: "tag", id: t.id })),
    ...S.tasks.map((t) => ({ kind: "Task", label: t.title || "Untitled", run: () => openItem("task", t.id) })),
    ...S.events.map((e) => ({ kind: "Event", label: e.title || "Untitled", run: () => openItem("event", e.id) })),
    ...S.notes.map((n) => ({ kind: "Note", label: n.title || "Untitled", run: () => { go({ page: "notes" }); openItem("note", n.id); } })),
  ];
}

export function CommandPalette({ setTheme }: { setTheme: (id: "ui" | "ui-dark") => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpenState] = useState(false);
  const openRef = useRef(false);
  const setOpen = (o: boolean) => { openRef.current = o; setOpenState(o); };
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);

  useEffect(() => {
    controller = {
      open: (prefill) => {
        setQ(prefill); setIndex(0); setOpen(true);
        requestAnimationFrame(() => { input.current?.focus(); input.current?.setSelectionRange(prefill.length, prefill.length); });
      },
      close: () => setOpen(false),
      isOpen: () => openRef.current,
    };
    return () => { controller = null; };
  }, []);

  // What to show: "create this" for what was typed, then the best matches (or the first few commands).
  const p = parse(q, S.today);
  const entries: Entry[] = [];
  if (open) {
    if (q.trim() && p.title) {
      const when = [p.date && (p.date === S.today ? "Today" : p.date), p.time && p.time + (p.end ? "–" + p.end : "")].filter(Boolean).join(", ");
      entries.push({ create: true, kind: p.kind ?? "note", label: p.title, sub: when, run: () => createFrom(q) });
    }
    const all = commandEntries(setTheme);
    entries.push(...(q.trim() ? rank(all, q, 8) : all.slice(0, 9)));
  }
  const active = Math.min(index, Math.max(0, entries.length - 1));
  useEffect(() => { document.getElementById(`pal-opt-${active}`)?.scrollIntoView?.({ block: "nearest" }); }, [active, q]);

  const run = (e: Entry) => { setOpen(false); void e.run(); };
  const mirror: React.ReactNode[] = [];
  let at = 0;
  for (const t of p.tokens) {
    if (t.start > at) mirror.push(q.slice(at, t.start));
    mirror.push(<span key={t.start} className={"tok tok-" + t.type}>{q.slice(t.start, t.end)}</span>);
    at = t.end;
  }
  mirror.push(q.slice(at));

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent hideClose aria-describedby={undefined} className="top-[12vh] w-[660px] translate-y-0 gap-0 overflow-hidden p-0">
        <DialogTitle className="sr-only">Search or create</DialogTitle>
        <>
          <div className="pal-input-wrap">
            <div id="pal-hl" aria-hidden="true">{mirror.map((m, i) => <Fragment key={i}>{m}</Fragment>)}</div>
            <input id="pal-input" ref={input} type="text" placeholder="Search, or create anything…" aria-label="Search or create" autoComplete="off" spellCheck={false}
              role="combobox" aria-expanded="true" aria-controls="pal-list" aria-activedescendant={entries.length ? `pal-opt-${active}` : undefined}
              value={q} onChange={(e) => { setQ(e.target.value); setIndex(0); }}
              onKeyDown={(e) => {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setIndex(Math.max(0, Math.min(entries.length - 1, active + (e.key === "ArrowDown" ? 1 : -1)))); }
                else if (e.key === "Enter" && entries[active]) { e.preventDefault(); run(entries[active]); }
              }} />
          </div>
          <ul id="pal-list" role="listbox">
            {entries.length === 0 && <li className="pal-row none">Nothing matches</li>}
            {entries.map((e, i) => (
              <li key={i} id={`pal-opt-${i}`} role="option" aria-selected={i === active} className={"pal-row" + (i === active ? " active" : "") + (e.create ? " create" : "")} onClick={() => run(e)}>
                {e.create && <span className="dot-red" />}
                <div className="grow"><div className="lbl">{e.label}</div>{e.sub && <div className="muted small">{e.sub}</div>}</div>
                <span className={e.create ? `kind-pill ${e.kind}` : "kind"}>{e.create ? e.kind[0]?.toUpperCase() + e.kind.slice(1) : e.kind}</span>
              </li>
            ))}
          </ul>
          <div className="pal-hint">Try: <code>new event tomorrow 10:00 Design meeting</code> · <code>call Anna friday 16:00 #work !high</code></div>
        </>
      </DialogContent>
    </Dialog>
  );
}
