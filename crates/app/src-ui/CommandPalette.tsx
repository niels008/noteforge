// The command palette (Cmd/Ctrl+K): search anything, run commands, or create a task, event or note by typing
// it in plain words ("call Anna friday 16:00 #work !high"). The pieces Quick Add understood are tinted.

import { togglePane } from "./resize";
import { lockApp } from "./lock";
import { Fragment, useEffect, useRef, useState } from "react";
import type { NoteSummary } from "./bindings/NoteSummary";
import { openSettings, SECTION_TITLES, searchSettings } from "./settingsIndex";
import { Icon } from "./components/ui/icon";
import { go, nav, openItem } from "./nav";
import { createNote, emptyTrash } from "./notes";
import { rank, snippet } from "./palette";
import { defaultEnd, parse } from "./quickadd";
import { S, productFiling, reload } from "./store";
import { addProduct, byRecent, chooseProduct } from "./ProductSwitcher";
import { createTaskFromText } from "./tasks";
import type { Route } from "./types";
import { call, dialogOpen, toast } from "./ui";
import { MAIN } from "./Sidebar";
import { Dialog, DialogContent, DialogTitle } from "./components/ui/dialog";

/** One line in the palette: a command, a place to go, an item to open, or "create this" for what was typed. */
interface Entry { kind: string; label: string; run: () => unknown; create?: boolean; sub?: string; group?: string }
const ICONS: Record<string, string> = { Note: "file-text", Task: "square-check-big", Event: "calendar", Folder: "folder", Tag: "tag", Setting: "settings", Command: "sparkles", Page: "arrow-right", Text: "file-text" };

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
    const id = await call("create_event", { input: { title: p.title, notes: "", date: p.date, start: p.time, end: p.end ?? defaultEnd(p.time), book: productFiling().book, tags: productFiling().tag && !tags.includes(productFiling().tag!) ? [...tags, productFiling().tag!] : tags, done: false } });
    await reload();
    openItem("event", id);
  } else {
    const n = await call("create_note", { ...productFiling(), status: null }); // filed in the selected product
    const id = await call("update_note", { id: n.id, title: p.title, body: "", pinned: false }); // the file is named after the title
    if (p.tags.length) { const mine = productFiling().tag; const ids = await ensureTags(p.tags); await call("set_note_tags", { id, tags: mine && !ids.includes(mine) ? [...ids, mine] : ids }); } // keeps the product tag
    await reload();
    go({ page: "notes" });
    openItem("note", id);
  }
  toast("Created");
}

const MAXES: Record<string, number> = { Pages: 4, Settings: 5, Notes: 6, "In note text": 5, Tasks: 5, Events: 4, "Folders and tags": 4, Commands: 4 };

/** Everything that can be searched, by group. Titles are ranked on this computer; text inside notes comes from `textHits`. */
function groups(q: string, textHits: NoteSummary[], setTheme: (id: "ui" | "ui-dark") => void): [string, Entry[]][] {
  const goTo = (kind: string, label: string, route: Route): Entry => ({ kind, label, run: () => go(route) });
  const note = (n: NoteSummary, sub?: string): Entry => ({ kind: "Note", label: n.title || "Untitled", sub: sub ?? (n.book ? S.bookById.get(n.book)?.name : undefined), run: () => { go({ page: "notes" }); openItem("note", n.id); } });
  const commands: Entry[] = [
    { kind: "Command", label: "New note", run: createNote },
    ...byRecent(S.products.products).map((p) => ({ kind: "Command", label: `Switch to product: ${p.name}`, run: () => chooseProduct(p.id) })),
    ...(S.products.products.length > 0 ? [{ kind: "Command", label: "Show all products", run: () => chooseProduct(null) }, { kind: "Command", label: "Show notes without a product", run: () => chooseProduct("none") }] : []),
    { kind: "Command", label: "New product…", run: addProduct },
    { kind: "Command", label: "Lock Noteforge (Ctrl/Cmd+L)", run: lockApp },
    { kind: "Command", label: "Switch to light theme", run: () => setTheme("ui") },
    { kind: "Command", label: "Switch to dark theme", run: () => setTheme("ui-dark") },
    { kind: "Command", label: "Toggle side panel", run: () => document.body.classList.toggle("rail-hidden") },
    { kind: "Command", label: "Toggle sidebar", run: () => { togglePane("side"); } },
    ...(S.side.trash ? [{ kind: "Command", label: "Empty trash", run: emptyTrash }] : []),
  ];
  const pages: Entry[] = [...MAIN.map(([id, label]) => goTo("Page", label, { page: id })), goTo("Page", "Settings", { page: "settings" })];
  if (!q.trim()) {
    return [["Recent", S.recent.map((n) => note(n))], ["Pages", pages.slice(0, 6)], ["Commands", commands.slice(0, 4)]];
  }
  const ql = q.trim().toLowerCase();
  const inNotes = (text: string) => text.toLowerCase().includes(ql);
  const titleNotes = rank(S.notes.map((n) => ({ n, label: n.title || "Untitled" })), q, 6).map((x) => note(x.n));
  const shownIds = new Set(rank(S.notes.map((n) => ({ n, label: n.title || "Untitled" })), q, 6).map((x) => x.n.id));
  const textNotes = textHits.filter((n) => !shownIds.has(n.id)).map((n) => note(n, snippet(n.preview, q)));
  const tasks = S.tasks.map((t) => ({ t, label: t.title || "Untitled" }));
  const taskTitle = rank(tasks, q, 5).map(({ t }): Entry => ({ kind: "Task", label: t.title || "Untitled", sub: [t.status, t.due && `due ${t.due}`].filter(Boolean).join(" · "), run: () => openItem("task", t.id) }));
  const taskText = S.tasks.filter((t) => inNotes(t.notes) && !taskTitle.some((e) => e.label === (t.title || "Untitled"))).map((t): Entry => ({ kind: "Task", label: t.title || "Untitled", sub: snippet(t.notes, q), run: () => openItem("task", t.id) }));
  const eventRow = (e: (typeof S.events)[number], sub: string): Entry => ({ kind: "Event", label: e.title || "Untitled", sub, run: () => openItem("event", e.id) });
  const evTitle = rank(S.events.map((e) => ({ e, label: e.title || "Untitled" })), q, 4).map(({ e }) => eventRow(e, [e.date, e.start].filter(Boolean).join(" ")));
  const evText = S.events.filter((e) => inNotes(e.notes) && !evTitle.some((x) => x.label === (e.title || "Untitled"))).map((e) => eventRow(e, snippet(e.notes, q)));
  const places = [
    ...S.side.books.map((b) => goTo("Folder", b.name, { page: "scope", kind: "book", id: b.id })),
    ...S.side.tags.map((t) => goTo("Tag", t.name, { page: "scope", kind: "tag", id: t.id })),
  ];
  const settings: Entry[] = searchSettings(q).map((r) => ({ kind: "Setting", label: r.label, sub: `Settings › ${SECTION_TITLES[r.section] ?? r.section} · ${r.desc}`, run: () => openSettings(r.section) }));
  return [
    ["Pages", rank(pages, q, MAXES["Pages"])],
    ["Settings", settings.slice(0, MAXES["Settings"])],
    ["Notes", titleNotes],
    ["In note text", textNotes.slice(0, MAXES["In note text"])],
    ["Tasks", [...taskTitle, ...taskText].slice(0, MAXES["Tasks"])],
    ["Events", [...evTitle, ...evText].slice(0, MAXES["Events"])],
    ["Folders and tags", rank(places, q, MAXES["Folders and tags"])],
    ["Commands", rank(commands, q, MAXES["Commands"])],
  ];
}

export function CommandPalette({ setTheme }: { setTheme: (id: "ui" | "ui-dark") => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpenState] = useState(false);
  const openRef = useRef(false);
  const setOpen = (o: boolean) => { openRef.current = o; setOpenState(o); };
  const [q, setQ] = useState("");
  const [index, setIndex] = useState(0);
  const [textHits, setTextHits] = useState<NoteSummary[]>([]);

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

  // Text inside notes is searched by the vault index, a moment after typing stops.
  useEffect(() => {
    if (!open || q.trim().length < 2) { setTextHits([]); return; }
    let stale = false;
    const t = setTimeout(() => { call("list_notes", { filter: { kind: "all" }, query: q.trim() }).then((r) => { if (!stale) setTextHits(r.slice(0, 12)); }).catch(() => {}); }, 150);
    return () => { stale = true; clearTimeout(t); };
  }, [q, open]);

  // What to show: "create this" for what was typed, then the best matches (or the first few commands).
  const p = parse(q, S.today);
  const entries: Entry[] = [];
  if (open) {
    // Plain words are a search first: "create" then comes last. A phrase with a date, time, tag or priority is a creation first.
    let create: Entry | null = null;
    if (q.trim() && p.title) {
      const when = [p.date && (p.date === S.today ? "Today" : p.date), p.time && p.time + (p.end ? "–" + p.end : "")].filter(Boolean).join(", ");
      create = { create: true, kind: p.kind ?? "note", label: p.title, sub: when, run: () => createFrom(q) };
    }
    if (create && p.tokens.length > 0) entries.push(create);
    for (const [group, list] of groups(q, textHits, setTheme)) for (const e of list) entries.push({ ...e, group });
    if (create && p.tokens.length === 0) entries.push({ ...create, group: "Create" });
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
            <input id="pal-input" ref={input} type="text" placeholder="Search everything, or create something…" aria-label="Search or create" autoComplete="off" spellCheck={false}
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
              <Fragment key={i}>
                {e.group && e.group !== entries[i - 1]?.group && <li role="presentation" className="pal-group">{e.group}</li>}
                <li id={`pal-opt-${i}`} role="option" aria-selected={i === active} className={"pal-row" + (i === active ? " active" : "") + (e.create ? " create" : "")} onClick={() => run(e)} onMouseMove={() => { if (i !== active) setIndex(i); }}>
                  {e.create ? <span className="dot-red" /> : <Icon name={ICONS[e.kind] ?? "file"} className="ico" />}
                  <div className="grow min-w-0"><div className="lbl">{e.label}</div>{e.sub && <div className="muted small sub">{e.sub}</div>}</div>
                  {e.create ? <span className={`kind-pill ${e.kind}`}>{e.kind[0]?.toUpperCase() + e.kind.slice(1)}</span> : <span className="kind">{e.kind}</span>}
                  <span className="enter" aria-hidden="true">↵</span>
                </li>
              </Fragment>
            ))}
          </ul>
          <div className="pal-hint">↑↓ to move · ↵ to open · Esc to close. Searches pages, settings, notes (also their text), tasks, events, folders and tags. Or create: <code>call Anna friday 16:00 #work !high</code></div>
        </>
      </DialogContent>
    </Dialog>
  );
}
