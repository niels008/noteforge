// The left sidebar: main pages, favourites, recent notes, folders and tags.

import { Fragment, useState, useSyncExternalStore, type ReactNode } from "react";
import type { BookView, TagView } from "./api";
import { back, canBack, go, nav, openItem } from "./nav";
import { GROUPS, ICONS, SECTION_TITLES, searchSettings, setSettingsQuery, setSettingsSection, settingsUi, subscribeSettingsUi } from "./settingsIndex";
import { SearchField } from "./components/search-field";
import { emptyTrash, setNotesTab } from "./notes";
import { S, reload } from "./store";
import type { Page, Route } from "./types";
import { NAV_ICONS, ask, call, tagColor } from "./ui";
import { Icon } from "./components/ui/icon";
import { Tip } from "./components/ui/tooltip";

export const MAIN: [Page, string, string][] = [
  ["today", "Today", NAV_ICONS.today], ["upcoming", "Upcoming", NAV_ICONS.upcoming], ["calendar", "Calendar", NAV_ICONS.calendar], ["notes", "Notes", NAV_ICONS.notes], ["meetings", "Meetings", NAV_ICONS.meetings], ["ask", "Ask", NAV_ICONS.ask], ["brief", "Briefing", NAV_ICONS.brief], ["product", "Product", NAV_ICONS.product],
  ["graph", "Graph", NAV_ICONS.graph], ["secrets", "Secrets", NAV_ICONS.secrets], ["tasks", "Board", NAV_ICONS.tasks], ["events", "Events", NAV_ICONS.events],
];

const isRoute = (r: Route) => JSON.stringify(nav.route) === JSON.stringify(r);

interface RowAction { icon?: string; text?: string; title: string; run: () => unknown }
interface NavRowProps {
  id?: string; icon?: string; dot?: string; label: string; count?: number | null; route?: Route; onClick?: () => void; actions?: RowAction[]; depth?: number; active?: boolean;
}

/** The trash can with a lid that can swing open (class "lid-open" on the row): used while a note or task is dropped in. */
const TrashCan = () => (
  <svg className="trash-can" viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" /><path d="M10 11v6M14 11v6" />
    <g className="trash-lid"><path d="M3 6h18" /><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" /></g>
  </svg>
);

function NavRow({ id, icon, dot, label, count, route, onClick, actions = [], depth = 0, active }: NavRowProps) {
  const on = active ?? (route !== undefined && isRoute(route));
  const open = onClick ?? (() => { if (route) go(route); });
  return (
    <div id={id} className={"nav-row" + (on ? " active" : "")} tabIndex={0} role="link" style={depth ? { paddingLeft: 12 + depth * 16 } : undefined}
      onClick={open} onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) open(); }}>
      {dot !== undefined
        ? <span className="nav-dot" style={{ "--c": dot || "#8a8a8e" } as React.CSSProperties} />
        : <span className="nav-ico">{id === "nav-trash" ? <TrashCan /> : icon && <Icon name={icon} />}</span>}
      <span className="nav-label">{label}</span>
      {count ? <span key={count} className="nav-count">{count}</span> : null}
      {actions.length > 0 && (
        <span className="nav-acts">
          {actions.map((a) => (
            <Tip key={a.title} text={a.title}><button aria-label={a.title} onClick={(e) => { e.stopPropagation(); void a.run(); }}>{a.icon ? <Icon name={a.icon} /> : a.text}</button></Tip>
          ))}
        </span>
      )}
    </div>
  );
}

/** A group's rows. They stay mounted so folding can animate the height; while folded they are hidden from the keyboard and screen readers. */
const Fold = ({ open, children }: { open: boolean; children: ReactNode }) => (
  <div className="fold" data-open={open}><div className="fold-inner" inert={!open}>{children}</div></div>
);

const GroupHead = ({ label, onAdd, addTitle, open, onToggle }: { label: string; onAdd?: () => void; addTitle?: string; open?: boolean; onToggle?: () => void }): ReactNode => (
  <div className="nav-group">
    {onToggle
      ? <button className="nav-fold" aria-expanded={open} onClick={onToggle}><Icon name="chevron-right" /><span>{label}</span></button>
      : <span>{label}</span>}{onAdd && <Tip text={addTitle ?? "Add"}><button aria-label={addTitle} onClick={onAdd}><Icon name="plus" /></button></Tip>}</div>
);

// ---- folder and tag actions -----------------------------------------------------------------------

async function addBook(parent: string | null) {
  const name = await ask({ title: parent ? "New sub-folder" : "New folder", value: "", ok: "Create" });
  if (!name) return;
  const id = await call("create_book", { name, parent });
  await reload();
  go({ page: "scope", kind: "book", id });
}
async function renameBook(b: BookView) {
  const name = await ask({ title: "Rename folder", value: b.name, ok: "Rename" });
  if (name && name !== b.name) { await call("rename_book", { id: b.id, name }); await reload(); }
}
async function deleteBook(b: BookView) {
  if (!(await ask({ title: `Delete "${b.name}"?`, text: "Notes in it are kept and move up one level. Tasks and events keep pointing at nothing, so give them a new folder if you need one.", ok: "Delete", danger: true }))) return;
  await call("delete_book", { id: b.id });
  if (nav.route.id === b.id) go({ page: "today" });
  await reload();
}
async function addTag() {
  const name = await ask({ title: "New tag", value: "", ok: "Create" });
  if (!name) return;
  const id = await call("create_tag", { name });
  await reload();
  go({ page: "scope", kind: "tag", id });
}
async function renameTag(t: TagView) {
  const name = await ask({ title: "Rename tag", value: t.name, ok: "Rename" });
  if (name && name !== t.name) { await call("rename_tag", { id: t.id, name }); await reload(); }
}
async function colorTag(t: TagView) {
  const c = await ask({ title: `Colour for "${t.name}"`, text: "A hex colour like #3fb870. Leave blank to clear.", value: t.color ?? "", ok: "Set" });
  if (c === null && !t.color) return;
  await call("set_tag_color", { id: t.id, color: c || null }).catch(() => {});
  await reload();
}
async function deleteTag(t: TagView) {
  if (!(await ask({ title: `Delete tag "${t.name}"?`, text: "It is removed from everything that uses it.", ok: "Delete", danger: true }))) return;
  await call("delete_tag", { id: t.id });
  if (nav.route.id === t.id) go({ page: "today" });
  await reload();
}

// ---- the sidebar ----------------------------------------------------------------------------------

function Folders({ parent, depth, kids }: { parent: string | null; depth: number; kids: Map<string | null, BookView[]> }) {
  return (
    <>
      {(kids.get(parent) ?? []).map((b) => (
        <Fragment key={b.id}>
          <NavRow icon={NAV_ICONS.folder} label={b.name} depth={depth} route={{ page: "scope", kind: "book", id: b.id }}
            actions={[{ icon: "plus", title: "New sub-folder", run: () => addBook(b.id) }, { icon: "pencil", title: "Rename folder", run: () => renameBook(b) }, { icon: "x", title: "Delete folder", run: () => deleteBook(b) }]} />
          <Folders parent={b.id} depth={depth + 1} kids={kids} />
        </Fragment>
      ))}
    </>
  );
}

const FOLDED_KEY = "noteforge.sidebar.folded";
const loadFolded = (): string[] => { try { return JSON.parse(localStorage.getItem(FOLDED_KEY) ?? "[]"); } catch { return []; } };

function LibraryNav() {
  const [folded, setFolded] = useState<string[]>(loadFolded);
  const isOpen = (k: string) => !folded.includes(k);
  const toggle = (k: string) => setFolded((f) => {
    const next = f.includes(k) ? f.filter((x) => x !== k) : [...f, k];
    try { localStorage.setItem(FOLDED_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
    return next;
  });
  const recent = S.recent.filter((n) => !n.pinned).slice(0, 4);
  const kids = new Map<string | null, BookView[]>();
  for (const b of S.side.books) {
    const key = S.side.books.some((p) => p.id === b.parent) ? b.parent : null;
    kids.set(key, [...(kids.get(key) ?? []), b]);
  }
  const openNote = (id: string) => () => { go({ page: "notes" }); openItem("note", id); };
  return (
    <>

      {(S.favorites.length > 0 || recent.length > 0) && <GroupHead label="Favorites & recent" open={isOpen("notes")} onToggle={() => toggle("notes")} />}
      <Fold open={isOpen("notes")}>
        {S.favorites.slice(0, 6).map((n) => <NavRow key={n.id} icon={NAV_ICONS.star} label={n.title || "Untitled"} active={nav.item?.id === n.id} onClick={openNote(n.id)} />)}
        {recent.map((n) => <NavRow key={n.id} icon={NAV_ICONS.notes} label={n.title || "Untitled"} active={nav.item?.id === n.id} onClick={openNote(n.id)} />)}
      </Fold>

      <GroupHead label="Folders" onAdd={() => void addBook(null)} addTitle="New folder" open={isOpen("folders")} onToggle={() => toggle("folders")} />
      <Fold open={isOpen("folders")}>
        <Folders parent={null} depth={0} kids={kids} />
        {!S.side.books.length && <div className="nav-hint">No folders yet</div>}
      </Fold>

      <GroupHead label="Tags" onAdd={() => void addTag()} addTitle="New tag" open={isOpen("tags")} onToggle={() => toggle("tags")} />
      <Fold open={isOpen("tags")}>
        {S.side.tags.map((t) => (
          <NavRow key={t.id} dot={tagColor(t)} label={t.name} route={{ page: "scope", kind: "tag", id: t.id }}
            actions={[{ icon: "circle-dot", title: "Set colour", run: () => colorTag(t) }, { icon: "pencil", title: "Rename tag", run: () => renameTag(t) }, { icon: "x", title: "Delete tag", run: () => deleteTag(t) }]} />
        ))}
        {!S.side.tags.length && <div className="nav-hint">No tags yet</div>}
      </Fold>

      <div className="nav-spacer" />
      <NavRow id="nav-trash" icon={NAV_ICONS.trash} label="Trash" count={S.side.trash || null} active={false}
        onClick={() => { setNotesTab("trash"); go({ page: "notes" }); void reload("page"); }}
        actions={S.side.trash ? [{ text: "Empty", title: "Empty trash", run: emptyTrash }] : []} />
    </>
  );
}


/** Settings take over the sidebar: a way back, a search box and the sections in groups (the page shows the open one). */
function SettingsNav() {
  const { active, q } = useSyncExternalStore(subscribeSettingsUi, settingsUi, settingsUi);
  const hits = q.trim() ? new Set(searchSettings(q).map((r) => r.section)) : null;
  return (
    <div className="flex flex-col gap-4 px-2 pb-4 pt-2">
      <button type="button" className="flex w-fit cursor-pointer items-center gap-2 rounded-md border-0 bg-transparent px-2 py-1.5 text-sm text-[var(--frame-text)] hover:bg-[var(--frame-hover,rgba(127,127,127,.12))]"
        onClick={() => (canBack() ? back() : go({ page: "today" }))}><Icon name="arrow-left" className="size-4" />Back to app</button>
      <SearchField aria-label="Search settings" placeholder="Search settings" value={q} onChange={(e) => setSettingsQuery(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape" && q) { e.stopPropagation(); setSettingsQuery(""); } }} />
      <nav aria-label="Settings sections" className="flex flex-col gap-4">
        {GROUPS.map(([group, ids]) => (
          <div key={group} className="flex flex-col gap-0.5">
            <div className="px-2 pb-1 text-xs font-medium text-[var(--frame-muted)]">{group}</div>
            {ids.map((id) => {
              const on = hits ? hits.has(id) : id === active;
              return (
                <button key={id} type="button" aria-current={on ? "page" : undefined} onClick={() => setSettingsSection(id)}
                  className={"flex cursor-pointer items-center gap-2 rounded-md border-0 px-2 py-1.5 text-left text-sm text-[var(--frame-text)] " + (on ? "bg-[var(--frame-active)] font-medium" : "bg-transparent hover:bg-[var(--frame-hover,rgba(127,127,127,.12))]")}>
                  <Icon name={ICONS[id] ?? "circle-dot"} className="size-4 shrink-0 opacity-70" />{SECTION_TITLES[id]}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  );
}

export function Sidebar() { return nav.route.page === "settings" ? <SettingsNav /> : <LibraryNav />; }
