// The app shell: top bar, page routing, the right-hand panel and shortcuts. Sidebar, palette and dialogs are React components.

import "./devmock"; // dev server only (?mock): a stand-in backend for the browser. Must come first.
import { CalendarPage, calendarKey } from "./CalendarPage";
import { back, canBack, canForward, closeItem, forward, go, nav, onNav, openItem } from "./nav";
import { collapseNote, createNote, flush as flushNotes, noteDetail, reloadOpenNote } from "./notes";
import { GraphPage } from "./GraphPage";
import { ScopePage } from "./ScopePage";
import { NotesPage } from "./NotesPage";
import { reload, subscribe } from "./store";
import type { ItemKind, OpenItem, Page } from "./types";
import { EventDetail, InboxPanel, TaskDetail } from "./RailPanels";
import { AgendaPage, TasksPage, TodayPage } from "./TaskPages";
import { icon as lucide } from "./icons";
import { $, call, dialogOpen, toast } from "./ui";
import { Toaster } from "./components/ui/sonner";
import { createRoot } from "react-dom/client";
import { ProductSwitcher } from "./ProductSwitcher";
import { lockApp } from "./lock";
import { startAutolock } from "./autolock";
import { initResize, showPane, syncPanes, togglePane } from "./resize";
import { LockScreen } from "./LockScreen";
import { TourHost } from "./Tour";
import { UpdateHost } from "./Updates";
import { applyHoliday } from "./holiday";
import { DialogHost } from "./DialogHost";
import { AskAboutHost } from "./AskAbout";
import { CommandPalette, closePalette, openPalette, paletteOpen } from "./CommandPalette";
import { Strip } from "./Strip";
import { AssistantPanel } from "./AssistantPanel";
import { StatusBar } from "./StatusBar";
import { Sidebar } from "./Sidebar";

const page = $("page"), rail = $("rail"), nav_ = $("nav");
createRoot($("dialog-root")).render(<><Toaster /><DialogHost /><AskAboutHost /><CommandPalette setTheme={(id) => setTheme(id)} /></>);
if (/Mac/i.test(navigator.platform)) document.body.classList.add("mac");

import { SecretsPage } from "./SecretsPage";
import { SettingsPage } from "./SettingsPage";
import { MeetingsPage } from "./MeetingsPage";
import { Onboarding } from "./Onboarding";
import { MeetPromptHost } from "./MeetPrompt";
import { AskPage } from "./AskPage";
import { BriefPage } from "./BriefPage";
import { ProductPage } from "./ProductPage";
import { TaskPickerHost } from "./TasksFromNote";
import { createSlot, reactPage, unmountReact } from "./react-bridge";

import "./tailwind.css";
import { applyMotion } from "./motion";
import { DEFAULT_ZOOM, getZoom, savedZoom, setZoom, stepZoom } from "./zoom";
setZoom(savedZoom(localStorage)).catch(() => {});
applyMotion();

// The top bar buttons are written in index.html; give them their Lucide icons.
for (const [id, name] of [["tb-side", "panel-left"], ["tb-back", "chevron-left"], ["tb-fwd", "chevron-right"], ["tb-new", "plus"], ["tb-ai", "sparkles"], ["tb-page", "panel-middle"], ["tb-rail", "panel-right"], ["settings", "settings"]]) {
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
applyHoliday();

// ---- sidebar ------------------------------------------------------------------------------------

initResize($("frame"));
const navRoot = createRoot(nav_);
const stripRoot = createRoot($("strip"));
const statusRoot = createRoot($("statusbar"));

function renderSidebar() {
  $("side-panel").classList.toggle("settings-mode", nav.route.page === "settings");
  navRoot.render(<Sidebar />);
  stripRoot.render(<Strip />);
  statusRoot.render(<StatusBar />);
  $<HTMLButtonElement>("tb-back").disabled = !canBack();
  $<HTMLButtonElement>("tb-fwd").disabled = !canForward();
}

// ---- pages and the right-hand panel ---------------------------------------------------------------

/** What a page or panel builder returns: elements, possibly nested in arrays, with gaps for things not shown. */
type Mountable = Node | false | null | undefined | readonly Mountable[];
const flatNodes = (m: Mountable): Node[] => (Array.isArray(m) ? m.flatMap(flatNodes) : m instanceof Node ? [m] : []);

const REACT_PAGES = new Set<Page>(["today", "upcoming", "events", "tasks", "secrets", "settings", "notes", "meetings", "ask", "brief", "product", "scope", "graph", "calendar"]);

function renderPage() {
  const r = nav.route;
  let nodes: Mountable;
  switch (r.page) {
    case "upcoming": nodes = reactPage("upcoming", <AgendaPage title="Upcoming" sub="Next 30 days" />); break;
    case "calendar": nodes = reactPage("calendar", <CalendarPage />); break;
    case "notes": nodes = reactPage("notes", <NotesPage />); break;
    case "meetings": nodes = reactPage("meetings", <MeetingsPage />); break;
    case "ask": nodes = reactPage("ask", <AskPage />); break;
    case "brief": nodes = reactPage("brief", <BriefPage />); break;
    case "product": nodes = reactPage("product", <ProductPage />); break;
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
  // The same React view is not taken out and put back: that would reset the scroll position inside it
  // (the calendar's time grid jumped to the top whenever an event was opened).
  const next = flatNodes(nodes);
  const same = next.length === page.childNodes.length && next.every((n, i) => page.childNodes[i] === n);
  if (!same) page.replaceChildren(...next);
  page.scrollTop = top;
}

const railSlot = createSlot();

function renderRail() {
  const item = nav.item;
  rail.className = "card rail" + (item?.kind === "note" ? " rail-note" : "");
  document.body.classList.toggle("has-note", item?.kind === "note");
  document.body.classList.toggle("has-item", Boolean(item));
  if (item) showPane("rail"); // an opened note or task lives in the side panel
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

// ---- wiring ---------------------------------------------------------------------------------------

$("searchbar").addEventListener("click", () => openPalette());
$("tb-new").addEventListener("click", () => openPalette("new task "));
$("tb-back").addEventListener("click", back);
$("tb-fwd").addEventListener("click", forward);
$("tb-side").addEventListener("click", () => togglePane("side"));
$("tb-page").addEventListener("click", () => togglePane("page"));
$("tb-rail").addEventListener("click", () => togglePane("rail"));
$("settings").addEventListener("click", () => go({ page: "settings" }));

// The assistant drawer is built the first time it is opened and then only shown and hidden.
let assistantRoot: ReturnType<typeof createRoot> | null = null;
function toggleAssistant(open = $("assistant").hidden) {
  const el = $("assistant");
  if (open && !assistantRoot) { assistantRoot = createRoot(el); assistantRoot.render(<AssistantPanel onClose={() => toggleAssistant(false)} />); }
  el.hidden = !open;
  $("tb-ai").setAttribute("aria-pressed", String(open));
  if (open) setTimeout(() => el.querySelector<HTMLTextAreaElement>("textarea")?.focus(), 50);
}
$("tb-ai").addEventListener("click", () => toggleAssistant());
$("tb-vault").addEventListener("click", () => go({ page: "settings" }));
// Loaded after the unlock: before it nothing is open, and a failed call would show an error toast on the lock page.
const paintVaultChip = () => call("vault_info").then((v) => { const name = v.path.split(/[\\/]/).filter(Boolean).pop() ?? "Noteforge"; $("tb-vault-name").textContent = name; }).catch(() => {});

document.addEventListener("keydown", (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); if (paletteOpen()) closePalette(); else openPalette(); }
  else if (mod && !e.shiftKey && e.key.toLowerCase() === "n" && !dialogOpen()) { e.preventDefault(); openPalette("new task "); }
  else if (mod && e.shiftKey && e.key.toLowerCase() === "n" && !dialogOpen()) { e.preventDefault(); createNote(); }
  else if (mod && e.key.toLowerCase() === "s") { e.preventDefault(); flushNotes().then(() => toast("Saved")); }
  else if (mod && (e.key === "=" || e.key === "+")) { e.preventDefault(); setZoom(stepZoom(getZoom(), 1)).then((z) => toast(`Size ${Math.round(z * 100)}%`)); }
  else if (mod && e.key === "-") { e.preventDefault(); setZoom(stepZoom(getZoom(), -1)).then((z) => toast(`Size ${Math.round(z * 100)}%`)); }
  else if (mod && e.key === "0") { e.preventDefault(); setZoom(DEFAULT_ZOOM).then((z) => toast(`Size ${Math.round(z * 100)}%`)); }
  else if (mod && !e.shiftKey && e.key.toLowerCase() === "l") { e.preventDefault(); void lockApp(); }
  else if (mod && e.key === ",") { e.preventDefault(); go({ page: "settings" }); }
  else if (mod && e.key.toLowerCase() === "j") { e.preventDefault(); toggleAssistant(); }
  else if (mod && e.shiftKey && e.key.toLowerCase() === "p") { e.preventDefault(); const chip = document.querySelector<HTMLElement>(".product-chip"); chip?.focus(); chip?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })); }
  else if (mod && e.key.toLowerCase() === "f" && !dialogOpen() && !paletteOpen()) {
    e.preventDefault();
    if (nav.route.page !== "notes") go({ page: "notes" });
    setTimeout(() => document.querySelector<HTMLElement>(".search-input, [role=searchbox]")?.focus(), 0);
  }
  else if (mod && e.key === "[") { e.preventDefault(); back(); }
  else if (mod && e.key === "]") { e.preventDefault(); forward(); }
  else if (e.key === "Escape" && !dialogOpen() && !paletteOpen() && !$("assistant").hidden) toggleAssistant(false);
  else if (e.key === "Escape" && !dialogOpen() && !paletteOpen() && nav.item) closeItem();
  else if (nav.route.page === "calendar" && !dialogOpen() && !paletteOpen() && !(e.target instanceof HTMLElement && (/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable))) {
    if (calendarKey(e)) e.preventDefault(); // Google Calendar keys: d w m 3 t j k c
  }
});

window.addEventListener("blur", flushNotes);
// Coming back to the app: pick up notes added or edited by other programs (an editor, a sync tool…).
window.addEventListener("focus", async () => {
  if (!unlocked) return;
  try {
    if (await call("refresh_vault")) { await reload(); await reloadOpenNote(); }
  } catch { /* the vault folder may be temporarily unavailable; try again at the next focus */ }
});
document.addEventListener("visibilitychange", () => { if (document.hidden) flushNotes(); });
// Keep "now" honest: the current-time line and overdue colours move on without any user action.
setInterval(() => { if (unlocked && !document.hidden && ["calendar", "today"].includes(nav.route.page)) reload("page"); }, 60000);

// Deep links: "#/calendar" opens that page, also while the app is running.
const PAGES: readonly Page[] = ["today", "upcoming", "calendar", "notes", "meetings", "ask", "brief", "product", "graph", "secrets", "tasks", "events", "settings"];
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

// Shows the lock page and resolves once the person has unlocked. Skipped when the data is already open.
let unlocked = false;
async function unlockFirst() {
  if (!(await call("lock_status"))) { unlocked = true; return; }
  const root = createRoot($("lock-root"));
  await new Promise<void>((done) => root.render(<LockScreen onUnlocked={done} />));
  root.unmount();
  unlocked = true;
}

// The first time only: explain and ask for the permissions the app may need, then remember that it was done.
async function onboardFirst() {
  try { if ((await call("permissions_status")).onboarded) return; } catch { return; }
  const root = createRoot($("lock-root"));
  await new Promise<void>((done) => root.render(<Onboarding onDone={done} theme={theme} setTheme={(id) => { if (isThemeId(id)) setTheme(id); }} />));
  root.unmount();
}

(async function init() {
  await unlockFirst();
  await onboardFirst();
  createRoot($("tb-product")).render(<ProductSwitcher />);
  paintVaultChip();
  startAutolock(() => void lockApp(), async () => (await call("meet_status")).phase !== "idle"); // a recording is never interrupted
  createRoot($("prompt-root")).render(<><MeetPromptHost /><TaskPickerHost /><TourHost /><UpdateHost /></>); // only now: it needs the opened data
  const p = pageFromHash(), it = itemFromHash();
  if (p) nav.route = { page: p };
  if (it) { nav.route = { page: it.kind === "note" ? "notes" : it.kind === "event" ? "calendar" : "tasks" }; nav.item = it; }
  if (window.innerWidth < 1000) document.body.classList.add("sidebar-hidden");
  syncPanes();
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
// The floating meeting widget asks for a saved meeting note to be opened.
void window.__TAURI__?.event.listen("open-note", (e: { payload: string | null }) => { if (e.payload && unlocked) { go({ page: "notes" }); openItem("note", e.payload); } });
void window.__TAURI__?.event.listen("data-changed", async () => { if (!unlocked) return; await reload(); await reloadOpenNote(); });
