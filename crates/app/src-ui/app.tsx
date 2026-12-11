// The app shell: top bar, sidebar, page routing, the right-hand panel, Quick Add and shortcuts.

import { calendarKey, calendarPage } from "./calendar";
import { back, canBack, canForward, closeItem, forward, go, nav, onNav, openItem } from "./nav";
import { collapseNote, createNote, emptyTrash, flush as flushNotes, noteDetail, cycleMode, reloadOpenNote, setNotesTab } from "./notes";
import { GraphPage } from "./GraphPage";
import { ScopePage } from "./ScopePage";
import { NotesPage } from "./NotesPage";
import { rank } from "./palette";
import { defaultEnd, parse } from "./quickadd";
import { S, reload, subscribe } from "./store";
import type { BookView, TagView } from "./api";
import type { ItemKind, OpenItem, Page, Route } from "./types";
import { createTaskFromText } from "./tasks";
import { EventDetail, InboxPanel, TaskDetail } from "./RailPanels";
import { AgendaPage, TasksPage, TodayPage } from "./TaskPages";
import { icon as lucide } from "./icons";
import { $, ICON, ask, call, h, setStatusElement, tagColor, toast } from "./ui";

setStatusElement($("status"));
const page = $("page"), rail = $("rail"), nav_ = $("nav"), dlg = $<HTMLDialogElement>("dlg"), pal = $<HTMLDialogElement>("palette");
if (/Mac/i.test(navigator.platform)) document.body.classList.add("mac");

import { SecretsPage } from "./SecretsPage";
import { SettingsPage } from "./SettingsPage";
import { createSlot, reactPage, unmountReact } from "./react-bridge";

import "./tailwind.css";
import { DEFAULT_ZOOM, getZoom, savedZoom, setZoom, stepZoom } from "./zoom";
setZoom(savedZoom(localStorage)).catch(() => {});

// The top bar buttons are written in index.html; give them their Lucide icons.
for (const [id, name] of [["tb-side", "panel-left"], ["tb-back", "chevron-left"], ["tb-fwd", "chevron-right"], ["tb-new", "plus"], ["tb-rail", "panel-right"], ["settings", "settings"]]) {
  document.getElementById(id)?.replaceChildren(lucide(name));
}
document.querySelector("#searchbar .s-ico")?.replaceChildren(lucide("search"));

// ---- theme --------------------------------------------------------------------------------------

const THEME_IDS = ["ui", "ui-dark"] as const;
type ThemeId = (typeof THEME_IDS)[number];
const isThemeId = (t: string | null): t is ThemeId => THEME_IDS.some((id) => id === t);
// Earlier versions had more themes: a saved dark one becomes the dark theme, anything else the light one.
const theme = (): ThemeId => { const t = localStorage.getItem("nf.theme2"); return isThemeId(t) ? t : t === "dark" ? "ui-dark" : "ui"; };
function setTheme(t: ThemeId) {
  localStorage.setItem("nf.theme2", t);
  document.documentElement.dataset.theme = t;
  if (nav.route.page === "settings") renderPage();
}
document.documentElement.dataset.theme = theme();

// ---- sidebar ------------------------------------------------------------------------------------

const MAIN: [Page, string, SVGSVGElement][] = [["today", "Today", ICON.today], ["upcoming", "Upcoming", ICON.upcoming], ["calendar", "Calendar", ICON.calendar],
  ["notes", "Notes", ICON.notes], ["graph", "Graph", ICON.graph], ["secrets", "Secrets", ICON.secrets], ["tasks", "Tasks", ICON.tasks], ["events", "Events", ICON.events]];

const isRoute = (r: Route) => JSON.stringify(nav.route) === JSON.stringify(r);

type NavAction = [glyph: string, title: string, run: () => unknown];
interface NavRowOptions {
  icon?: Node | string;
  dot?: string | null; // a coloured dot instead of an icon
  label: string;
  count?: number | null;
  route?: Route;
  onclick?: () => void;
  acts?: NavAction[];
  depth?: number;
  active?: boolean;
}

function navRow({ icon, dot, label, count, route, onclick, acts = [], depth = 0, active }: NavRowOptions): HTMLElement {
  const on = active ?? (route !== undefined && isRoute(route));
  const row = h("div", { class: "nav-row" + (on ? " active" : ""), tabIndex: 0, role: "link", style: depth ? `padding-left:${12 + depth * 16}px` : null,
    onclick: onclick ?? (() => { if (route) go(route); }), onkeydown: (e) => { if (e.key === "Enter" && e.target === row) (onclick ?? (() => { if (route) go(route); }))(); } },
  dot !== undefined ? h("span", { class: "nav-dot", vars: { "--c": dot || "#8a8a8e" } }) : h("span", { class: "nav-ico" }, icon instanceof Node ? icon.cloneNode(true) : icon),
  h("span", { class: "nav-label" }, label),
  count ? h("span", { class: "nav-count" }, count) : null,
  acts.length ? h("span", { class: "nav-acts" }, acts.map(([glyph, title, fn]) => h("button", { title, "aria-label": title, onclick: (e) => { e.stopPropagation(); void fn(); } }, glyph))) : null);
  return row;
}

const groupHead = (label: string, onAdd?: () => void, addTitle?: string) => h("div", { class: "nav-group" }, h("span", {}, label), onAdd && h("button", { title: addTitle, "aria-label": addTitle, onclick: onAdd }, "+"));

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

function renderSidebar() {
  const today = S.today;
  const dueCount = S.tasks.filter((t) => !t.parent && t.status !== "done" && t.due && t.due <= today).length + S.events.filter((e) => e.date === today).length;
  const frag: HTMLElement[] = [];
  for (const [id, label, icon] of MAIN) frag.push(navRow({ icon, label, route: { page: id }, count: id === "today" ? dueCount || null : null }));

  if (S.favorites.length) {
    frag.push(groupHead("Favorites"));
    for (const n of S.favorites.slice(0, 6)) frag.push(navRow({ icon: ICON.star, label: n.title || "Untitled", active: nav.item?.id === n.id, onclick: () => { go({ page: "notes" }); openItem("note", n.id); } }));
  }
  const recent = S.recent.filter((n) => !n.pinned).slice(0, 4);
  if (recent.length) {
    frag.push(groupHead("Recent"));
    for (const n of recent) frag.push(navRow({ icon: ICON.notes, label: n.title || "Untitled", active: nav.item?.id === n.id, onclick: () => { go({ page: "notes" }); openItem("note", n.id); } }));
  }

  frag.push(groupHead("Folders", () => addBook(null), "New folder"));
  const kids = new Map<string | null, BookView[]>();
  for (const b of S.side.books) {
    const key = S.side.books.some((p) => p.id === b.parent) ? b.parent : null;
    const list = kids.get(key) ?? [];
    list.push(b);
    kids.set(key, list);
  }
  const walk = (parent: string | null, depth: number) => {
    for (const b of kids.get(parent) ?? []) {
      frag.push(navRow({ icon: ICON.folder, label: b.name, depth, route: { page: "scope", kind: "book", id: b.id },
        acts: [["+", "New sub-folder", () => addBook(b.id)], ["✎", "Rename folder", () => renameBook(b)], ["✕", "Delete folder", () => deleteBook(b)]] }));
      walk(b.id, depth + 1);
    }
  };
  walk(null, 0);
  if (!S.side.books.length) frag.push(h("div", { class: "nav-hint" }, "No folders yet"));

  frag.push(groupHead("Tags", addTag, "New tag"));
  for (const t of S.side.tags) {
    frag.push(navRow({ dot: tagColor(t), label: t.name, route: { page: "scope", kind: "tag", id: t.id },
      acts: [["●", "Set colour", () => colorTag(t)], ["✎", "Rename tag", () => renameTag(t)], ["✕", "Delete tag", () => deleteTag(t)]] }));
  }
  if (!S.side.tags.length) frag.push(h("div", { class: "nav-hint" }, "No tags yet"));

  frag.push(h("div", { class: "nav-spacer" }), navRow({ icon: ICON.trash, label: "Trash", count: S.side.trash || null, onclick: () => { setNotesTab("trash"); go({ page: "notes" }); reload("page"); },
    active: false, acts: S.side.trash ? [["Empty", "Empty trash", emptyTrash]] : [] }));
  nav_.replaceChildren(...frag);
  $<HTMLButtonElement>("tb-back").disabled = !canBack();
  $<HTMLButtonElement>("tb-fwd").disabled = !canForward();
}

// ---- pages and the right-hand panel ---------------------------------------------------------------

/** What a page or panel builder returns: elements, possibly nested in arrays, with gaps for things not shown. */
type Mountable = Node | false | null | undefined | readonly Mountable[];
const flatNodes = (m: Mountable): Node[] => (Array.isArray(m) ? m.flatMap(flatNodes) : m instanceof Node ? [m] : []);

const REACT_PAGES = new Set<Page>(["today", "upcoming", "events", "tasks", "secrets", "settings", "notes", "scope", "graph"]);

function renderPage() {
  const r = nav.route;
  let nodes: Mountable;
  switch (r.page) {
    case "upcoming": nodes = reactPage("upcoming", <AgendaPage title="Upcoming" sub="Next 30 days" />); break;
    case "calendar": nodes = calendarPage(); break;
    case "notes": nodes = reactPage("notes", <NotesPage />); break;
    case "graph": nodes = reactPage("graph", <GraphPage />); break;
    case "secrets": nodes = reactPage("secrets", <SecretsPage />); break;
    case "tasks": nodes = reactPage("tasks", <TasksPage />); break;
    case "events": nodes = reactPage("events", <AgendaPage title="Events" sub="Next 30 days" tasks={false} />); break;
    case "scope": nodes = reactPage(`scope:${r.kind}:${r.id}`, <ScopePage {...r} />); break;
    case "settings": nodes = reactPage("settings", <SettingsPage theme={theme} setTheme={(id) => { if (isThemeId(id)) setTheme(id); }} />); break;
    default: nodes = reactPage("today", <TodayPage />);
  }
  const top = page.scrollTop;
  unmountReact(REACT_PAGES.has(r.page) ? (r.page === "scope" ? `scope:${r.kind}:${r.id}` : r.page) : undefined);
  page.className = `card page-${r.page}`;
  page.replaceChildren(...flatNodes(nodes));
  page.scrollTop = top;
  const grid = page.querySelector<HTMLElement>("[data-scroll-to]");
  if (grid) grid.scrollTop = Number(grid.dataset.scrollTo);
}

const railSlot = createSlot();

function renderRail() {
  const item = nav.item;
  rail.className = "card rail" + (item?.kind === "note" ? " rail-note" : "");
  document.body.classList.toggle("has-note", item?.kind === "note");
  document.body.classList.toggle("has-item", Boolean(item));
  if (item?.kind !== "note") collapseNote();
  if (item?.kind === "note") {
    railSlot.clear();
    rail.replaceChildren(...flatNodes(noteDetail(item.id)));
    return;
  }
  const view = !item ? railSlot.show("inbox", <InboxPanel />)
    : item.kind === "task" ? railSlot.show("task", <TaskDetail id={item.id} />)
    : railSlot.show("event", <EventDetail id={item.id} />);
  if (rail.firstChild !== view || rail.childNodes.length !== 1) rail.replaceChildren(view);
}

function renderAll() { renderSidebar(); renderPage(); renderRail(); }

subscribe((from) => {
  renderSidebar();
  renderPage();
  renderRail();
});
onNav(async () => { await flushNotes(); renderAll(); });

// ---- Quick Add and the command palette --------------------------------------------------------------

const palInput = $<HTMLInputElement>("pal-input"), palList = $("pal-list"), palHl = $("pal-hl");

/** One line in the palette: a command, a place to go, an item to open, or "create this" for what was typed. */
interface PaletteEntry { kind: string; label: string; run: () => unknown; create?: boolean; sub?: string }
let palShown: PaletteEntry[] = [], palIndex = 0;

async function ensureTags(names: string[]): Promise<string[]> {
  const ids: string[] = [];
  for (const n of names) ids.push(await call("create_tag", { name: n }));
  return ids;
}

async function createFrom(text: string) {
  const p = parse(text, S.today);
  if (!p.title) return;
  if (p.kind === "task") {
    const id = await createTaskFromText(text);
    if (id) { if (nav.route.page === "notes") go({ page: "tasks" }); openItem("task", id); }
  } else if (p.kind === "event") {
    if (!p.date) { toast("Say when it is, for example “tomorrow 10:00”", true); return; }
    const tags = await ensureTags(p.tags);
    const id = await call("create_event", { input: { title: p.title, notes: "", date: p.date, start: p.time, end: p.end ?? defaultEnd(p.time), book: null, tags } });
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

function commandEntries(): PaletteEntry[] {
  const goTo = (label: string, route: Route): PaletteEntry => ({ kind: "Go to", label, run: () => go(route) });
  return [
    { kind: "Command", label: "New note", run: createNote },
    ...MAIN.map(([id, label]) => goTo(label, { page: id })),
    goTo("Settings", { page: "settings" }),
    { kind: "Command", label: "Switch to light theme", run: () => setTheme("ui") },
    { kind: "Command", label: "Switch to dark theme", run: () => setTheme("ui-dark") },
    { kind: "Command", label: "Toggle side panel", run: () => document.body.classList.toggle("rail-hidden") },
    { kind: "Command", label: "Toggle sidebar", run: () => document.body.classList.toggle("sidebar-hidden") },
    ...(S.side.trash ? [{ kind: "Command", label: "Empty trash", run: emptyTrash }] : []),
    ...S.side.books.map((b) => goTo(`Folder: ${b.name}`, { page: "scope", kind: "book", id: b.id })),
    ...S.side.tags.map((t) => goTo(`Tag: ${t.name}`, { page: "scope", kind: "tag", id: t.id })),
    ...S.tasks.map((t) => ({ kind: "Task", label: t.title || "Untitled", run: () => openItem("task", t.id) })),
    ...S.events.map((e) => ({ kind: "Event", label: e.title || "Untitled", run: () => openItem("event", e.id) })),
    ...S.notes.map((n) => ({ kind: "Note", label: n.title || "Untitled", run: () => { go({ page: "notes" }); openItem("note", n.id); } })),
  ];
}

function renderPalette() {
  const q = palInput.value;
  const p = parse(q, S.today);
  // Highlight the pieces Quick Add understood. The mirror text is transparent; only its tints show.
  palHl.replaceChildren();
  let at = 0;
  for (const t of p.tokens) {
    if (t.start > at) palHl.append(q.slice(at, t.start));
    palHl.append(h("span", { class: "tok tok-" + t.type }, q.slice(t.start, t.end)));
    at = t.end;
  }
  palHl.append(q.slice(at));

  palShown = [];
  if (q.trim() && p.title) {
    const when = [p.date && (p.date === S.today ? "Today" : p.date), p.time && p.time + (p.end ? "–" + p.end : "")].filter(Boolean).join(", ");
    palShown.push({ create: true, kind: p.kind ?? "note", label: p.title, sub: when, run: () => createFrom(q) });
  }
  const found = q.trim() ? rank(commandEntries(), q, 8) : commandEntries().slice(0, 9);
  palShown.push(...found);
  palIndex = Math.min(palIndex, palShown.length - 1);
  palList.replaceChildren(...(palShown.length ? palShown.map((e, i) => {
    const li = h("li", { class: "pal-row" + (i === palIndex ? " active" : "") + (e.create ? " create" : ""), role: "option", onclick: () => runPalette(e) },
      e.create && h("span", { class: "dot-red" }),
      h("div", { class: "grow" }, h("div", { class: "lbl" }, e.label), e.sub && h("div", { class: "muted small" }, e.sub)),
      h("span", { class: e.create ? `kind-pill ${e.kind}` : "kind" }, e.create ? e.kind[0].toUpperCase() + e.kind.slice(1) : e.kind));
    return li;
  }) : [h("li", { class: "pal-row none" }, "Nothing matches")]));
  palList.children[palIndex]?.scrollIntoView?.({ block: "nearest" });
}

function runPalette(entry: PaletteEntry) {
  pal.close();
  entry.run();
}

function openPalette(prefill = "") {
  if (dlg.open) return;
  palInput.value = prefill;
  palIndex = 0;
  renderPalette();
  if (!pal.open) pal.showModal();
  palInput.focus();
  palInput.setSelectionRange(prefill.length, prefill.length);
}

palInput.addEventListener("input", () => { palIndex = 0; renderPalette(); });
palInput.addEventListener("keydown", (e) => {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    palIndex = Math.max(0, Math.min(palShown.length - 1, palIndex + (e.key === "ArrowDown" ? 1 : -1)));
    renderPalette();
  } else if (e.key === "Enter" && palShown[palIndex]) { e.preventDefault(); runPalette(palShown[palIndex]); }
});
pal.addEventListener("click", (e) => { if (e.target === pal) pal.close(); });

// ---- wiring ---------------------------------------------------------------------------------------

$("searchbar").addEventListener("click", () => openPalette());
$("tb-new").addEventListener("click", () => openPalette("new task "));
$("tb-back").addEventListener("click", back);
$("tb-fwd").addEventListener("click", forward);
$("tb-side").addEventListener("click", () => document.body.classList.toggle("sidebar-hidden"));
$("tb-rail").addEventListener("click", () => document.body.classList.toggle("rail-hidden"));
$("settings").addEventListener("click", () => go({ page: "settings" }));

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); if (pal.open) pal.close(); else openPalette(); }
  else if (mod && !e.shiftKey && e.key.toLowerCase() === "n" && !dlg.open) { e.preventDefault(); openPalette("new task "); }
  else if (mod && e.shiftKey && e.key.toLowerCase() === "n" && !dlg.open) { e.preventDefault(); createNote(); }
  else if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); flushNotes().then(() => toast("Saved")); }
  else if (mod && (e.key === "=" || e.key === "+")) { e.preventDefault(); setZoom(stepZoom(getZoom(), 1)).then((z) => toast(`Size ${Math.round(z * 100)}%`)); }
  else if (mod && e.key === "-") { e.preventDefault(); setZoom(stepZoom(getZoom(), -1)).then((z) => toast(`Size ${Math.round(z * 100)}%`)); }
  else if (mod && e.key === "0") { e.preventDefault(); setZoom(DEFAULT_ZOOM).then((z) => toast(`Size ${Math.round(z * 100)}%`)); }
  else if (mod && e.key === ",") { e.preventDefault(); go({ page: "settings" }); }
  else if (mod && e.key.toLowerCase() === "e" && nav.item?.kind === "note") { e.preventDefault(); cycleMode(); }
  else if (mod && e.key.toLowerCase() === "f" && !dlg.open && !pal.open) {
    e.preventDefault();
    if (nav.route.page !== "notes") go({ page: "notes" });
    setTimeout(() => document.querySelector<HTMLElement>(".search-input")?.focus(), 0);
  }
  else if (mod && e.key === "[") { e.preventDefault(); back(); }
  else if (mod && e.key === "]") { e.preventDefault(); forward(); }
  else if (e.key === "Escape" && !dlg.open && !pal.open && nav.item) closeItem();
  else if (nav.route.page === "calendar" && !dlg.open && !pal.open && !(e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable))) {
    if (calendarKey(e)) e.preventDefault(); // Google Calendar keys: d w m 3 t j k c
  }
});

window.addEventListener("blur", flushNotes);
// Coming back to the app: pick up notes added or edited by other programs (Obsidian, a sync tool…).
window.addEventListener("focus", async () => {
  try {
    if (await call("refresh_vault")) { await reload(); await reloadOpenNote(); }
  } catch { /* the vault folder may be temporarily unavailable; try again at the next focus */ }
});
document.addEventListener("visibilitychange", () => { if (document.hidden) flushNotes(); });
// Keep "now" honest: the current-time line and overdue colours move on without any user action.
setInterval(() => { if (!document.hidden && ["calendar", "today"].includes(nav.route.page)) reload("page"); }, 60000);

// Deep links: "#/calendar" opens that page, also while the app is running.
const PAGES: readonly Page[] = ["today", "upcoming", "calendar", "notes", "graph", "secrets", "tasks", "events", "settings"];
const pageFromHash = (): Page | null => { const m = /^#\/(\w+)/.exec(location.hash); return PAGES.find((p) => p === m?.[1]) ?? null; };
// "#/open/task/<id>" (also event, note) opens that item in the side panel.
const ITEM_KINDS: readonly ItemKind[] = ["task", "event", "note"];
const itemFromHash = (): OpenItem | null => {
  const m = /^#\/open\/(task|event|note)\/(.+)$/.exec(location.hash);
  const kind = ITEM_KINDS.find((k) => k === m?.[1]);
  return m && kind ? { kind, id: decodeURIComponent(m[2]) } : null;
};
window.addEventListener("hashchange", () => {
  const it = itemFromHash(), p = pageFromHash();
  if (it) { if (it.kind === "note") go({ page: "notes" }); openItem(it.kind, it.id); } else if (p) go({ page: p });
});

(async function init() {
  const p = pageFromHash(), it = itemFromHash();
  if (p) nav.route = { page: p };
  if (it) { nav.route = { page: it.kind === "note" ? "notes" : it.kind === "event" ? "calendar" : "tasks" }; nav.item = it; }
  if (window.innerWidth < 1000) document.body.classList.add("sidebar-hidden");
  await reload();
  renderAll();
})();

// The shell never scrolls as a whole. Without this, a tall element (a big embedded image, say) could
// scroll the clipped window and slide the top bar out of view.
for (const el of [document.scrollingElement, document.body, $("frame")]) el?.addEventListener("scroll", () => { el.scrollTop = 0; el.scrollLeft = 0; });
window.addEventListener("scroll", () => window.scrollTo(0, 0));

// A file dropped on the window would otherwise make the webview open it, replacing the whole app with
// the picture. Block that everywhere; the note editor handles drops on itself (and calls preventDefault first).
window.addEventListener("dragover", (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
window.addEventListener("drop", (e) => {
  if (!e.dataTransfer?.types.includes("Files") || e.defaultPrevented) return;
  e.preventDefault();
  toast("Open a note and drop the image onto it");
});

// An assistant (MCP) changed something: show it.
void window.__TAURI__?.event.listen("data-changed", async () => { await reload(); await reloadOpenNote(); });
