// Notes: the table page and the note editor, which lives in the right-hand panel and can expand.

import { CUSTOMER, SEGMENT, cleanValue, retag, tagValue } from "./research";
import { createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { AskBar } from "./components/ask-bar";
import { TranscriptView } from "./components/transcript-view";
import { hasTranscript } from "./transcript";
import { actionItems } from "./actions";
import { flyToTrash } from "./motion";
import type { BookView, JiraCard, LinkRef, TagView, TaskView } from "./api";
import { createEditor, FORMAT_TOOLS, type EditorHooks, type NoteEditor } from "./editor";
import { icon } from "./icons";
import { wordCount } from "./editing";
import { render as renderMarkdown } from "./markdown";
import { closeItem, go, openItem, renameItem } from "./nav";
import { S, activeProduct, productFiling, reload } from "./store";
import { ask, call, h, toast, toastUndo } from "./ui";
import { openTaskPicker } from "./TasksFromNote";
import { MeetingBar } from "./MeetingBar";
import { meetingHead } from "./meetingsview";

// ---- the table ----------------------------------------------------------------------------------

export type NotesTab = "all" | "favorites" | "trash";
let notesTab: NotesTab = "all";
export const setNotesTab = (t: NotesTab) => { notesTab = t; };
export const getNotesTab = (): NotesTab => notesTab;

export async function createNote() {
  const filing = productFiling();
  const note = await call("create_note", { ...filing, status: null }); // filed in the active product, if any
  await reload();
  openItem("note", note.id);
  const product = activeProduct();
  if (product && filing.book) {
    toastUndo(`Filed in ${product.name}`, "Undo", () => {
      void (async () => { try { const id = await call("set_note_book", { id: note.id, book: null }); await call("set_note_tags", { id, tags: [] }); await reload(); } catch (e) { toast(String(e), true); } })();
    });
  }
}

// ---- the editor ---------------------------------------------------------------------------------

const names: { list: LinkRef[] } = { list: [] }; // note titles for [[ autocomplete

/** The editor's DOM, built once and reused for every note. */
interface EditorParts {
  root: HTMLDivElement;
  title: HTMLInputElement;
  editor: NoteEditor;
  host: HTMLDivElement;
  actionBar: HTMLDivElement;
  actionText: HTMLSpanElement;
  transDock: HTMLDivElement;
  transBtn: HTMLButtonElement;
  meetBar: HTMLDivElement;
  bookSel: HTMLSelectElement;
  tagsBox: HTMLDivElement;
  pin: HTMLButtonElement;
  trash: HTMLButtonElement;
  trashBar: HTMLDivElement;
  purge: HTMLButtonElement;
  statsEl: HTMLSpanElement;
  expand: HTMLButtonElement;
  backlinks: HTMLDivElement;
  linkedTasks: HTMLDivElement;
  toolbar: HTMLDivElement;
}
interface EditorState {
  built: EditorParts | null;
  id: string | null;
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  wide: boolean;
  trashed: boolean;
  pinned: boolean;
  book: string | null;
  tags: string[];
}
const ed: EditorState = { built: null, id: null, dirty: false, timer: undefined, wide: false, trashed: false, pinned: false, book: null, tags: [] };

function build(): EditorParts {
  const title = h("input", { class: "detail-title", placeholder: "Title", "aria-label": "Title", autocomplete: "off", oninput: schedule,
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); editor.focus(); } } });
  const host = h("div", { class: "note-panes" });
  const editor = createEditor(host, {
    changed: () => { schedule(); stats(); },
    followLink: (t) => void followLink(t),
    openTag,
    noteNames: () => names.list,
    currentId: () => ed.id,
    addImages: (files, at) => void addImages(files, at),
    hydrate: (el) => void hydrateEmbeds(el),
  });
  const toolbar = h("div", { class: "format-bar", role: "toolbar", "aria-label": "Formatting" },
    ...FORMAT_TOOLS.map((t) => h("button", { type: "button", class: "icon-btn", title: t.label, "aria-label": t.label,
      onmousedown: (e) => e.preventDefault(), onclick: () => editor.format(t.kind) }, icon(t.icon))));
  const askDock = h("div", { class: "ask-dock" });
  const meetBar = h("div", { class: "meeting-bar-host" });
  const transDock = h("div", { class: "transcript-dock", hidden: true });
  const actionText = h("span", {});
  const actionBar = h("div", { class: "action-bar", hidden: true }, icon("square-check-big"), actionText,
    h("button", { type: "button", class: "pill-btn solid", onclick: async () => { if (ed.id === null) return; await flush(); openTaskPicker(ed.id, title.value.trim() || "Untitled"); } }, "Make tasks"));
  const transBtn = h("button", { type: "button", class: "pill-btn", hidden: true, "aria-pressed": "false", onclick: () => { showTranscript = !showTranscript; paintTranscript(); } }, "Transcript");
  const bookSel = h("select", { class: "pill-select", "aria-label": "Folder", onchange: async () => {
    await flush();
    if (ed.id === null) return;
    adopt(await call("set_note_book", { id: ed.id, book: bookSel.value || null }));
    ed.book = bookSel.value || null;
    await reload("detail");
  } });
  const tagsBox = h("div", { class: "chips-edit" });
  const pin = h("button", { class: "icon-btn", title: "Pin as favorite", "aria-label": "Pin as favorite", "aria-pressed": "false", onclick: async () => { ed.pinned = !ed.pinned; ed.dirty = true; await flush(); paintPin(); } });
  const mkTasks = h("button", { class: "icon-btn", title: "Make tasks from this note", "aria-label": "Make tasks from this note", onclick: async () => { if (ed.id === null) return; await flush(); openTaskPicker(ed.id, title.value.trim() || "Untitled"); } }, "☑");
  const expand = h("button", { class: "icon-btn", title: "Expand", "aria-label": "Expand", onclick: () => setWide(!ed.wide) }, "⤢");
  const trash = h("button", { class: "icon-btn", title: "Move to trash", "aria-label": "Move to trash", onclick: trashNote }, "🗑");
  const close = h("button", { class: "round-sm", title: "Close", "aria-label": "Close", onclick: () => { setWide(false); closeItem(); } }, "✕");
  const restore = h("button", { class: "pill-btn solid", onclick: restoreNote }, "Restore");
  const purge = h("button", { class: "pill-btn danger", onclick: purgeNote }, "Delete forever");
  const trashBar = h("div", { class: "trash-bar", hidden: true }, h("span", {}, "This note is in the trash."), restore, purge);
  const statsEl = h("span", {});
  const backlinks = h("div", { class: "backlinks", hidden: true });
  const linkedTasks = h("div", { class: "backlinks", hidden: true });
  // An image dropped on the open note outside the text (title, tags…) goes in at the cursor; over the text the editor places it.
  const root = h("div", { class: "note-editor",
    ondragover: (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); },
    ondrop: (e) => {
      const files = imageFiles(e.dataTransfer);
      if (!files.length || ed.trashed || e.defaultPrevented) return;
      e.preventDefault();
      void addImages(files, null);
    } },
    h("div", { class: "detail-top wrap" }, bookSel, h("span", { class: "spacer" }), transBtn, mkTasks, pin, expand, trash, close),
    trashBar, title, meetBar, tagsBox, actionBar, toolbar, host, transDock, backlinks, linkedTasks, h("div", { class: "note-foot" }, statsEl), askDock);
  ed.built = { root, title, editor, bookSel, tagsBox, pin, trash, trashBar, purge, statsEl, expand, backlinks, linkedTasks, toolbar, host, transDock, transBtn, meetBar, actionBar, actionText };
  return ed.built;
}

let askRoot: Root | null = null;
let transRoot: Root | null = null;
let showTranscript = false;
let focusQuote: string | null = null; // a quote to find in the transcript of the note that is about to open

/** Opens a note in its Transcript view at the line that holds this quote (falls back to the plain note). */
export function openNoteAtQuote(id: string, quote: string): void {
  focusQuote = quote;
  go({ page: "notes" });
  openItem("note", id);
  if (ed.id === id) { showTranscript = hasTranscript(parts().editor.text()); paintTranscript(); focusQuote = null; } // already open: no reload happens
  else window.setTimeout(() => { focusQuote = null; }, 5000); // in case the note never loads
}
const parts = (): EditorParts => ed.built || build();

function stats(): void {
  const { editor, statsEl } = parts();
  const w = wordCount(editor.text());
  statsEl.textContent = `${w} word${w === 1 ? "" : "s"}`;
}

// ---- pasted and dropped images --------------------------------------------------------------------

const imageFiles = (data: DataTransfer | null | undefined): File[] => [...(data?.files ?? [])].filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));

const toBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

// Saves each image into the vault (attachments folder) and inserts ![[name]] at `at` (or at the cursor).
async function addImages(files: File[], at: number | null = null, target?: NoteEditor): Promise<void> {
  const editor = target ?? parts().editor;
  let pos = at;
  for (const file of files) {
    if (file.size > 20 * 1024 * 1024) { toast("That image is larger than 20 MB"); continue; }
    try {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
      const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
      // Pasted screenshots are all called "image.png"; keep real names, time-stamp the anonymous ones.
      const name = /^image\.\w+$/i.test(file.name) || !file.name ? `Pasted image ${stamp}.${ext}` : file.name;
      const saved = await call("add_image", { name, data: await toBase64(file) });
      const text = `![[${saved}]]\n`;
      editor.insert(text, pos);
      if (pos !== null) pos += text.length;
    } catch (e) { toast(String(e)); }
  }
}

// ---- links, tags and embeds -------------------------------------------------------------------------

async function followLink(target: string | undefined): Promise<void> {
  if (!target) return; // [[#Heading]] points into this same note
  await flush();
  let id = await call("resolve_link", { target });
  if (!id) { // an unresolved link creates the note, as in Obsidian
    const n = await call("create_note", { ...productFiling(), status: null });
    id = await call("update_note", { id: n.id, title: target, body: "", pinned: false });
    await reload();
  }
  openItem("note", id);
}

function openTag(name: string | undefined): void {
  if (!name) return;
  const tag = S.side.tags.find((t) => t.name.toLowerCase() === name.toLowerCase());
  if (tag) go({ page: "scope", kind: "tag", id: tag.id });
}

const imageCache = new Map<string, string>();
async function hydrateEmbeds(root: HTMLElement, depth = 0): Promise<void> {
  // The editor hands over the embed element itself; the old preview handed over a container around embeds.
  const embeds = [...(root.matches(".embed") ? [root] : []), ...root.querySelectorAll<HTMLElement>(".embed")];
  for (const el of embeds) {
    if (el.dataset.jira) { await hydrateJira(el); continue; }
    const target = el.dataset.target ?? "";
    try {
      if (/\.(png|jpe?g|gif|webp|svg)$/i.test(target)) {
        if (!imageCache.has(target)) imageCache.set(target, await call("attachment_url", { target }));
        el.replaceChildren(h("img", { class: "embed-img", src: imageCache.get(target), alt: target }),
          h("button", { class: "embed-remove", type: "button", title: "Remove picture from this note", "aria-label": `Remove picture ${target} from this note` }, "×"));
      } else if (/\.[a-z0-9]{2,4}$/i.test(target) && !/\.md$/i.test(target)) {
        el.replaceChildren(icon("paperclip"), " " + target);
      } else if (depth === 0) {
        const id = await call("resolve_link", { target });
        if (!id) { el.classList.add("missing"); el.title = "Note not found"; continue; }
        const note = await call("get_note", { id });
        const body = h("div", { class: "embed-body markdown" });
        body.innerHTML = renderMarkdown(note.body); // nested embeds stay as plain names: no cycles
        el.classList.add("embed-note");
        el.replaceChildren(h("a", { class: "embed-title wikilink", href: "#", dataset: { target: id } }, note.title), body);
      }
    } catch { el.classList.add("missing"); el.title = "Could not load this embed"; }
  }
}

// A Jira address on its own line: the issue's key, title and status, from the connected Jira (read-only). Without a
// connection, or for an issue that cannot be read, the address stays a plain link.
const jiraCards = new Map<string, Promise<JiraCard>>();
async function hydrateJira(el: HTMLElement): Promise<void> {
  const url = el.dataset.jira ?? "";
  try {
    let p = jiraCards.get(url);
    if (!p) { p = call("jira_issue", { url }); jiraCards.set(url, p); setTimeout(() => jiraCards.delete(url), 120_000); }
    const c = await p;
    el.classList.add("jira-card");
    el.replaceChildren(
      h("span", { class: "jira-key" }, icon("square-check-big"), c.key),
      h("span", { class: "jira-title" }, c.title),
      h("span", { class: "lozenge " + c.status }, c.status_name || c.status),
      h("button", { class: "jira-open", type: "button", title: "Open in Jira", "aria-label": `Open ${c.key} in Jira`, onclick: (e) => { e.preventDefault(); e.stopPropagation(); void call("jira_open", { id: "j:" + c.key }); } }, icon("external-link")));
  } catch (e) {
    jiraCards.delete(url);
    el.classList.add("jira-plain");
    el.title = String(e);
  }
}

function paintBacklinks(list: LinkRef[]): void {
  const { backlinks } = parts();
  backlinks.hidden = !list.length || ed.trashed;
  backlinks.replaceChildren(h("h4", {}, "Backlinks", h("span", { class: "muted" }, list.length)),
    ...list.map((n) => h("button", { class: "backlink", onclick: async () => { await flush(); openItem("note", n.id); } }, n.title)));
}

// Tasks whose notes link to this note, so a note shows what it is being used for.
async function paintLinkedTasks(id: string): Promise<void> {
  const { linkedTasks } = parts();
  let ids: string[] = [];
  try { ids = await call("tasks_for_note", { id }); } catch { /* shown by call() */ }
  if (ed.id !== id) return; // another note was opened meanwhile
  const tasks = ids.map((t) => S.tasks.find((x) => x.id === t)).filter((x): x is TaskView => x !== undefined);
  linkedTasks.hidden = !tasks.length || ed.trashed;
  linkedTasks.replaceChildren(h("h4", {}, "Linked tasks", h("span", { class: "muted" }, tasks.length)),
    ...tasks.map((t) => h("button", { class: "backlink" + (t.status === "done" ? " is-done" : ""), onclick: async () => { await flush(); openItem("task", t.id); } }, (t.status === "done" ? "✓ " : "☐ ") + (t.title || "Untitled"))));
}

function paintPin(): void { const { pin } = parts(); pin.setAttribute("aria-pressed", String(ed.pinned)); pin.replaceChildren(icon("star", ed.pinned ? "filled" : "")); }

function setWide(on: boolean): void {
  ed.wide = on;
  document.body.classList.toggle("note-wide", on);
  const p = parts();
  p.root.classList.toggle("wide", on);
  p.expand.replaceChildren(icon(on ? "minimize-2" : "maximize-2"));
  p.expand.title = p.expand.ariaLabel = on ? "Collapse" : "Expand";
}
export const collapseNote = () => { if (ed.wide) setWide(false); };

let openWide = false;
/** Opens a note filling the window (the page and its list are hidden), like the Expand button. Close or Collapse brings them back. */
export function openNoteFullscreen(id: string): void {
  openWide = true;
  openItem("note", id);
}

function schedule(): void {
  ed.dirty = true;
  clearTimeout(ed.timer);
  // Renaming the file follows the title, so wait for a pause while the title is being typed.
  ed.timer = setTimeout(flush, document.activeElement === parts().title ? 1200 : 400);
}

// A note's id is its file path: after a rename or move the editor and the open panel follow it.
function adopt(id: string | null): void {
  if (!id || id === ed.id) return;
  ed.id = id;
  renameItem(id);
}

export async function flush(): Promise<void> {
  clearTimeout(ed.timer);
  if (!ed.dirty || ed.id === null || ed.trashed) return;
  ed.dirty = false;
  const { title, editor } = parts();
  try {
    adopt(await call("update_note", { id: ed.id, title: title.value, body: editor.text(), pinned: ed.pinned }));
    await reload("detail");
  } catch {
    ed.dirty = true; // keep the edit; the next change retries
  }
}

function renderBookSelect(): void {
  const { bookSel } = parts();
  bookSel.replaceChildren(h("option", { value: "" }, "No folder"));
  const kids = new Map<string | null, BookView[]>();
  for (const b of S.side.books) {
    const key = S.side.books.some((p) => p.id === b.parent) ? b.parent : null;
    const siblings = kids.get(key) ?? [];
    siblings.push(b);
    kids.set(key, siblings);
  }
  const walk = (parent: string | null, depth: number): void => {
    for (const b of kids.get(parent) ?? []) { bookSel.append(h("option", { value: b.id }, "  ".repeat(depth) + b.name)); walk(b.id, depth + 1); }
  };
  walk(null, 0);
  bookSel.value = ed.book ?? "";
}

/** A small box for the customer or segment of this note, kept as a `customer/…` or `segment/…` tag (see research.ts). */
function researchInput(prefix: string, label: string, listId: string): HTMLInputElement {
  const names = ed.tags.map((id) => S.tagById.get(id)?.name ?? "");
  const input = h("input", { class: "chip-input", placeholder: label, "aria-label": `${label} of this note`, list: listId, autocomplete: "off", maxLength: 60, title: `${label}: used by Product to count how many different ${label === "Customer" ? "customers" : "segments"} asked for something` });
  input.value = tagValue(names, prefix);
  input.style.width = "150px";
  const save = async () => {
    const before = tagValue(names, prefix);
    if (cleanValue(input.value) === before) return;
    const next = retag(names, prefix, input.value);
    const ids: string[] = [];
    for (const nm of next) {
      const known = S.side.tags.find((t) => t.name === nm);
      ids.push(known ? known.id : await call("create_tag", { name: nm }));
    }
    await setTags(ids);
  };
  input.addEventListener("blur", () => void save());
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); input.blur(); } });
  return input;
}

function renderTags(): void {
  const { tagsBox } = parts();
  const input = h("input", { class: "chip-input", placeholder: "+ tag", "aria-label": "Add tag", autocomplete: "off", maxLength: 80, onkeydown: async (e) => {
    if (e.key !== "Enter" || !input.value.trim()) return;
    e.preventDefault();
    const id = await call("create_tag", { name: input.value });
    if (!ed.tags.includes(id)) await setTags([...ed.tags, id]);
  } });
  const listOf = (prefix: string, id: string) => h("datalist", { id }, ...S.side.tags.filter((t) => t.name.startsWith(prefix)).map((t) => h("option", { value: t.name.slice(prefix.length) })));
  const plain = (t: TagView) => !t.name.startsWith(CUSTOMER) && !t.name.startsWith(SEGMENT); // those two have their own boxes
  tagsBox.replaceChildren(
    ...ed.tags.map((id) => S.tagById.get(id)).filter((t): t is TagView => t !== undefined && plain(t)).map((t) => h("span", { class: "chip tag-chip", vars: { "--c": t.color || "#3b64c9" } }, t.name,
      h("button", { class: "x", title: `Remove ${t.name}`, "aria-label": `Remove ${t.name}`, onclick: () => setTags(ed.tags.filter((x) => x !== t.id)) }, "✕"))),
    ...(ed.trashed ? [] : [researchInput(CUSTOMER, "Customer", "nf-customers"), researchInput(SEGMENT, "Segment", "nf-segments"), listOf(CUSTOMER, "nf-customers"), listOf(SEGMENT, "nf-segments"), input])); // (replaceChildren would turn a null into the text "null")
}

async function setTags(tags: string[]): Promise<void> {
  await flush();
  if (ed.id === null) return;
  await call("set_note_tags", { id: ed.id, tags });
  ed.tags = tags;
  await reload("detail");
  renderTags();
}

export async function loadNote(id: string): Promise<void> {
  await flush();
  const p = parts();
  const n = await call("get_note", { id });
  Object.assign(ed, { id: n.id, dirty: false, trashed: n.trashed, pinned: n.pinned, book: n.book, tags: n.tags });
  const untitled = !n.body.trim() && /^Untitled( \d+)?$/.test(n.title); // a brand-new note: leave the title for the user
  p.title.value = untitled ? "" : n.title;
  p.editor.load(n.body, n.trashed);
  call("note_names").then((l) => { names.list = l; });
  paintBacklinks(n.backlinks);
  paintLinkedTasks(n.id);
  p.title.readOnly = n.trashed;
  p.root.classList.toggle("is-trashed", n.trashed);
  p.trashBar.hidden = !n.trashed;
  p.toolbar.hidden = n.trashed; // a trashed note is read-only
  p.pin.hidden = p.trash.hidden = n.trashed;
  disarmPurge();
  renderBookSelect();
  renderTags();
  paintPin();
  stats();
  showTranscript = focusQuote !== null && hasTranscript(p.editor.text());
  paintTranscript();
  focusQuote = null; // used once
  if (untitled && !n.trashed) requestAnimationFrame(() => p.title.focus());
}

/** A meeting note gets a Notes / Transcript toggle: the transcript shows as chat bubbles instead of the editor. */
let meetRoot: ReturnType<typeof createRoot> | undefined;
function paintTranscript() {
  const p = parts();
  const body = p.editor.text();
  const has = hasTranscript(body);
  if (!has) showTranscript = false;
  p.transBtn.hidden = true; // the Notes / Transcript switch lives in the meeting bar under the title
  p.root.classList.toggle("is-meeting", meetingHead(body) !== null);
  meetRoot ??= createRoot(p.meetBar);
  meetRoot.render(createElement(MeetingBar, { id: ed.id ?? "", body, tags: ed.tags, hasTranscript: has, showTranscript, onToggle: (on: boolean) => { showTranscript = on; paintTranscript(); } }));
  // Action items the summary found that are not tasks yet: one click to make them tasks.
  const open = actionItems(body).filter((t) => !S.tasks.some((x) => x.title.trim().toLowerCase() === t.toLowerCase()));
  p.actionBar.hidden = open.length === 0 || ed.trashed;
  p.actionText.textContent = `${open.length} action item${open.length === 1 ? "" : "s"} from this meeting`;
  p.transBtn.textContent = showTranscript ? "Notes" : "Transcript";
  p.transBtn.setAttribute("aria-pressed", String(showTranscript));
  p.host.hidden = showTranscript;
  p.toolbar.hidden = showTranscript || ed.trashed;
  p.transDock.hidden = !showTranscript;
  if (showTranscript) {
    transRoot ??= createRoot(p.transDock);
    transRoot.render(createElement(TranscriptView, { body, noteId: ed.id ?? "", highlight: focusQuote ?? undefined, onCopied: () => toast("Transcript copied") }));
  }
}

export function noteDetail(id: string): HTMLDivElement[] {
  const p = parts();
  if (openWide) { openWide = false; setWide(true); }
  if (ed.id !== id) { ed.id = id; loadNote(id); } else { renderBookSelect(); renderTags(); paintTranscript(); }
  askRoot ??= createRoot(p.root.querySelector<HTMLElement>(".ask-dock")!);
  askRoot.render(createElement(AskBar, { key: id, noteId: id })); // "Ask anything" at the bottom of the note
  return [p.root];
}
export const currentNoteId = () => ed.id;

/** The open note as it is on screen now (edits not saved yet included), for the assistant. */
export function noteContext(): { id: string; title: string; text: string } | null {
  return ed.id !== null && ed.built && !ed.trashed ? { id: ed.id, title: ed.built.title.value, text: ed.built.editor.text() } : null;
}

/** Adds the assistant's draft to the end of the open note, or replaces the note's text with it. The caller asks first for a replace. */
export async function applyDraft(mode: "append" | "replace", draft: string, expectId: string | null = null): Promise<{ id: string; before: string }> {
  if (ed.id === null) throw "open a note first";
  if (expectId !== null && ed.id !== expectId) throw "this draft was written for another note: open that note first";
  await flush();
  const id = ed.id;
  const n = await call("get_note", { id });
  const body = mode === "append" ? n.body.replace(/\s+$/, "") + (n.body.trim() ? "\n\n" : "") + draft + "\n" : draft + "\n";
  await call("update_note", { id, title: n.title, body, pinned: n.pinned });
  await reload();
  await reloadOpenNote();
  return { id, before: n.body };
}

/** Puts a note's text back as it was before the assistant changed it. */
export async function restoreBody(id: string, body: string): Promise<void> {
  await flush();
  const n = await call("get_note", { id });
  await call("update_note", { id, title: n.title, body, pinned: n.pinned });
  await reload();
  await reloadOpenNote();
}

// The vault changed on disk (another program edited it): show the open note's new text.
export async function reloadOpenNote() {
  if (ed.id === null || ed.dirty) return;
  const id = ed.id;
  try { await loadNote(id); } catch { ed.id = null; closeItem(); }
}

async function afterLeaving() {
  ed.id = null;
  setWide(false);
  closeItem();
  await reload();
}
async function trashNote() {
  if (ed.id === null || ed.trashed) return;
  ed.dirty = false;
  clearTimeout(ed.timer);
  await flyToTrash(ed.id);
  await call("trash_note", { id: ed.id });
  toast("Moved to trash");
  await afterLeaving();
}
let purgeTimer: ReturnType<typeof setTimeout> | undefined;
function disarmPurge() { clearTimeout(purgeTimer); const { purge } = parts(); purge.classList.remove("armed"); purge.textContent = "Delete forever"; }
async function purgeNote() {
  const { purge } = parts();
  if (!purge.classList.contains("armed")) {
    purge.classList.add("armed");
    purge.textContent = "Click again to delete forever";
    purgeTimer = setTimeout(disarmPurge, 3000);
    return;
  }
  disarmPurge();
  if (ed.id === null) return;
  await call("delete_note", { id: ed.id });
  await afterLeaving();
}
async function restoreNote() {
  if (ed.id === null) return;
  const id = await call("restore_note", { id: ed.id });
  toast("Restored");
  renameItem(id);
  ed.id = null; // makes the panel load the restored note
  await reload();
}

/** Puts a note back from the trash list (the open panel reloads it if it is the one shown). */
export async function restoreNoteById(id: string): Promise<void> {
  await call("restore_note", { id });
  if (ed.id === id) ed.id = null;
  toast("Restored");
  await reload();
}

/** Deletes one note from the trash for good, after asking. */
export async function purgeNoteById(id: string, title: string): Promise<void> {
  const ok = await ask({ title: "Delete forever?", text: `“${title || "Untitled"}” will be deleted permanently.`, ok: "Delete forever", danger: true });
  if (!ok) return;
  await call("delete_note", { id });
  await reload();
}

export async function emptyTrash() {
  const n = S.side.trash;
  const ok = await ask({ title: "Empty the trash?", text: `${n} note${n === 1 ? "" : "s"} will be deleted permanently.`, ok: "Delete forever", danger: true });
  if (!ok) return;
  await call("empty_trash");
  await reload();
}

/** Hooks for an editor that lives outside the Notes panel (a task description): the same links, tags, pictures and embeds as a note. */
export function richTextHooks(editor: () => NoteEditor | null, changed: () => void, noteNames: () => LinkRef[]): EditorHooks {
  return {
    changed,
    followLink: (t) => void followLink(t),
    openTag,
    noteNames,
    currentId: () => null,
    addImages: (files, at) => { const e = editor(); if (e) void addImages(files, at, e); },
    hydrate: (el) => void hydrateEmbeds(el),
  };
}
