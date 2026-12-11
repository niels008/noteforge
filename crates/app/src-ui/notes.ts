// Notes: the table page and the note editor, which lives in the right-hand panel and can expand.

import type { BookView, LinkRef, NoteSummary, TagView, TaskView } from "./api";
import { caretIndexAt, setTextKeepingUndo } from "./caret";
import { removeEmbed } from "./embeds";
import { icon } from "./icons";
import { continueList, indentLines, toggleWrap, wordCount } from "./editing";
import { render as renderMarkdown, toggleTask } from "./markdown";
import { closeItem, go, openItem, renameItem } from "./nav";
import { S, reload } from "./store";
import { pageHeader } from "./tasks";
import { ask, call, h, tagChip, toast } from "./ui";

// ---- the table ----------------------------------------------------------------------------------

type NotesTab = "all" | "favorites" | "trash";
let notesTab: NotesTab = "all";
export const setNotesTab = (t: NotesTab) => { notesTab = t; };

function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// First line of a note for the table: drop leading Markdown markers like "## " or "- [ ] ".
const plain = (s: string) => s.replace(/^(#{1,6}\s+|[-*]\s+(\[[ xX]\]\s+)?|>\s*)/, "");

export function noteRows(list: NoteSummary[]): HTMLDivElement[] {
  if (!list.length) return [h("div", { class: "empty-note" }, notesTab === "trash" ? "The trash is empty." : "No notes found.")];
  return list.map((n) => {
    const book = n.book ? S.bookById.get(n.book) : null;
    const tags = n.tags.map((id) => S.tagById.get(id)).filter((t): t is TagView => t !== undefined);
    return h("div", { class: "item note", tabIndex: 0, role: "button", dataset: { id: n.id }, onclick: () => openItem("note", n.id),
      onkeydown: (e) => { if (e.key === "Enter" && e.target === e.currentTarget) openItem("note", n.id); } },
    h("span", { class: "note-ico" }, icon(n.pinned ? "star" : "file-text", n.pinned ? "filled" : "")),
    h("div", { class: "body" }, h("div", { class: "title" }, n.title || "Untitled"), n.preview && h("div", { class: "preview-line" }, plain(n.preview)),
      h("div", { class: "meta" }, h("span", { class: "muted" }, ago(n.updated_ms)), book && h("span", { class: "chip" }, icon("folder"), book.name), tags.slice(0, 3).map((t) => tagChip(t)))));
  });
}

export async function createNote() {
  const note = await call("create_note", { book: null, tag: null, status: null });
  await reload();
  openItem("note", note.id);
}

export function notesPage() {
  const rows = h("div", { class: "list notes-list" });
  const sourceFor = () => (notesTab === "trash" ? S.trashed : notesTab === "favorites" ? S.notes.filter((n) => n.pinned) : S.notes);
  const fill = (list: NoteSummary[]) => rows.replaceChildren(...noteRows(list));
  fill(sourceFor());
  const search = h("input", { class: "search-input", type: "search", placeholder: "Search notes…  notebook: tag: is:pinned", "aria-label": "Search notes", autocomplete: "off" });
  let timer: ReturnType<typeof setTimeout> | undefined;
  search.addEventListener("input", () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      if (!search.value.trim()) return fill(sourceFor());
      fill(await call("list_notes", { filter: { kind: notesTab === "trash" ? "trash" : notesTab === "favorites" ? "pinned" : "all" }, query: search.value }));
    }, 150);
  });
  const tab = (id: NotesTab, label: string, count: number) => h("button", { class: "tab" + (notesTab === id ? " on" : ""), onclick: () => { notesTab = id; reload("page"); } }, label, h("span", { class: "muted" }, count));
  const head = pageHeader("Notes", null, h("button", { class: "pill-btn solid", title: "New note", "aria-label": "New note", onclick: createNote }, "+"));
  return [head, h("div", { class: "tabs" }, tab("all", "All", S.notes.length), tab("favorites", "Favorites", S.notes.filter((n) => n.pinned).length), tab("trash", "Trash", S.trashed.length)),
    search, rows];
}

// ---- the editor ---------------------------------------------------------------------------------

const names: { list: LinkRef[] } = { list: [] }; // note titles for [[ autocomplete
const ac: { open: boolean; items: LinkRef[]; index: number; from: number } = { open: false, items: [], index: 0, from: 0 };

type Mode = "edit" | "split" | "view";
/** What a Markdown helper from ./editing returns: the new text and selection. */
interface TextEdit { value: string; start: number; end: number }
/** The editor's DOM, built once and reused for every note. */
interface EditorParts {
  root: HTMLDivElement;
  title: HTMLInputElement;
  body: HTMLTextAreaElement;
  preview: HTMLDivElement;
  panes: HTMLDivElement;
  bookSel: HTMLSelectElement;
  tagsBox: HTMLDivElement;
  modeBtns: HTMLButtonElement[];
  pin: HTMLButtonElement;
  trash: HTMLButtonElement;
  trashBar: HTMLDivElement;
  purge: HTMLButtonElement;
  statsEl: HTMLSpanElement;
  expand: HTMLButtonElement;
  backlinks: HTMLDivElement;
  linkedTasks: HTMLDivElement;
  popup: HTMLDivElement;
}
interface EditorState {
  built: EditorParts | null;
  id: string | null;
  dirty: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  mode: Mode;
  wide: boolean;
  trashed: boolean;
  pinned: boolean;
  book: string | null;
  tags: string[];
}
const ed: EditorState = { built: null, id: null, dirty: false, timer: undefined, mode: "edit", wide: false, trashed: false, pinned: false, book: null, tags: [] };

function build(): EditorParts {
  const title = h("input", { class: "detail-title", placeholder: "Title", "aria-label": "Title", autocomplete: "off", oninput: schedule,
    onkeydown: (e) => { if (e.key === "Enter") { e.preventDefault(); body.focus(); } } });
  const body = h("textarea", { class: "note-body", placeholder: "Write in Markdown…", "aria-label": "Note body", spellcheck: true,
    oninput: () => { schedule(); stats(); autocomplete(); if (ed.mode !== "edit") requestAnimationFrame(renderPreview); },
    onblur: () => setTimeout(closeAutocomplete, 150),
    onpaste: (e) => { const files = imageFiles(e.clipboardData); if (files.length) { e.preventDefault(); addImages(files); } },

    onkeydown: (e) => {
      if (ac.open && handleAutocompleteKey(e)) return;
      const { value, selectionStart: s, selectionEnd: en } = body;
      const mod = e.ctrlKey || e.metaKey;
      const apply = (r: TextEdit | null) => { if (!r) return false; setTextKeepingUndo(body, r.value, r.start, r.end); return true; };
      if (e.key === "Enter" && !mod && !e.shiftKey && s === en && apply(continueList(value, s))) e.preventDefault();
      else if (e.key === "Tab" && !mod) { e.preventDefault(); apply(indentLines(value, s, en, e.shiftKey)); }
      else if (mod && e.key.toLowerCase() === "b") { e.preventDefault(); apply(toggleWrap(value, s, en, "**")); }
      else if (mod && e.key.toLowerCase() === "i") { e.preventDefault(); apply(toggleWrap(value, s, en, "*")); }
    } });
  const preview = h("div", { class: "note-preview markdown", "aria-label": "Preview",
    onchange: (e) => {
      const box = e.target;
      if (box instanceof HTMLInputElement && box.matches('input[type="checkbox"][data-line]')) { setTextKeepingUndo(body, toggleTask(body.value, Number(box.dataset.line)), body.selectionStart, body.selectionEnd); renderPreview(); schedule(); }
    },
    onclick: (e) => {
      const t = e.target;
      if (!(t instanceof Element)) return;
      const rm = t.closest(".embed-remove");
      if (rm) { e.preventDefault(); const embed = rm.closest<HTMLElement>(".embed"); if (embed) removePicture(embed); return; }
      const a = t.closest("a");
      if (!a) return;
      e.preventDefault(); // never navigate the app window
      if (a.classList.contains("wikilink")) followLink(a.dataset.target);
      else if (a.classList.contains("hashtag")) openTag(a.dataset.tag);
    } });
  const panes = h("div", { class: "note-panes edit" }, body, preview);
  const bookSel = h("select", { class: "pill-select", "aria-label": "Folder", onchange: async () => {
    await flush();
    if (ed.id === null) return;
    adopt(await call("set_note_book", { id: ed.id, book: bookSel.value || null }));
    ed.book = bookSel.value || null;
    await reload("detail");
  } });
  const tagsBox = h("div", { class: "chips-edit" });
  const modeBtns = (["edit", "split", "view"] as const).map((m) => h("button", { dataset: { mode: m }, onclick: () => setMode(m) }, m === "edit" ? "Edit" : m === "split" ? "Split" : "Preview"));
  const pin = h("button", { class: "icon-btn", title: "Pin as favorite", "aria-label": "Pin as favorite", "aria-pressed": "false", onclick: async () => { ed.pinned = !ed.pinned; ed.dirty = true; await flush(); paintPin(); } });
  const expand = h("button", { class: "icon-btn", title: "Expand", "aria-label": "Expand", onclick: () => setWide(!ed.wide) }, "⤢");
  const trash = h("button", { class: "icon-btn", title: "Move to trash", "aria-label": "Move to trash", onclick: trashNote }, "🗑");
  const close = h("button", { class: "round-sm", title: "Close", "aria-label": "Close", onclick: () => { setWide(false); closeItem(); } }, "✕");
  const restore = h("button", { class: "pill-btn solid", onclick: restoreNote }, "Restore");
  const purge = h("button", { class: "pill-btn danger", onclick: purgeNote }, "Delete forever");
  const trashBar = h("div", { class: "trash-bar", hidden: true }, h("span", {}, "This note is in the trash."), restore, purge);
  const statsEl = h("span", {});
  const backlinks = h("div", { class: "backlinks", hidden: true });
  const linkedTasks = h("div", { class: "backlinks", hidden: true });
  const popup = h("div", { class: "wl-pop", role: "listbox", hidden: true });
  // Dropping an image anywhere on the open note adds it (the cursor position in the text is used).
  const root = h("div", { class: "note-editor",
    ondragover: (e) => {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      showDropCaret(e); // the text cursor follows the pointer so you can see where the image will land
    },
    ondrop: (e) => {
      const files = imageFiles(e.dataTransfer);
      if (!files.length || ed.trashed) return;
      e.preventDefault();
      addImages(files, dropIndex(e));
    } },
    h("div", { class: "detail-top wrap" }, bookSel, h("span", { class: "spacer" }), h("div", { class: "seg-pill modes" }, modeBtns), pin, expand, trash, close),
    trashBar, title, tagsBox, panes, popup, backlinks, linkedTasks, h("div", { class: "note-foot" }, statsEl));
  ed.built = { root, title, body, preview, panes, bookSel, tagsBox, modeBtns, pin, trash, trashBar, purge, statsEl, expand, backlinks, linkedTasks, popup };
  return ed.built;
}

const parts = (): EditorParts => ed.built || build();

function stats(): void {
  const { body, statsEl } = parts();
  const w = wordCount(body.value);
  statsEl.textContent = `${w} word${w === 1 ? "" : "s"}`;
}
function renderPreview(): void { const { preview, body } = parts(); preview.innerHTML = renderMarkdown(body.value); hydrateEmbeds(preview); }

// ---- pasted and dropped images --------------------------------------------------------------------

const imageFiles = (data: DataTransfer | null | undefined): File[] => [...(data?.files ?? [])].filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));

const toBase64 = (file: File) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).split(",")[1] ?? "");
  r.onerror = () => reject(r.error);
  r.readAsDataURL(file);
});

// Saves each image into the vault (attachments folder) and inserts ![[name]] at the cursor.
// Where in the text a drop at this pointer position goes: under the pointer when it is over the text,
// otherwise at the text cursor.
function dropIndex(e: DragEvent): number {
  const { body } = parts();
  const over = body.offsetParent !== null && e.target === body; // the editor pane is visible and under the pointer
  return over ? caretIndexAt(body, e.clientX, e.clientY) : body.selectionStart;
}
let dropFrame = 0; // 0 = no frame pending
function showDropCaret(e: DragEvent): void {
  const { body } = parts();
  if (e.target !== body || body.offsetParent === null || dropFrame) return;
  const [x, y] = [e.clientX, e.clientY];
  dropFrame = requestAnimationFrame(() => {
    dropFrame = 0;
    const at = caretIndexAt(body, x, y);
    body.focus({ preventScroll: true });
    body.setSelectionRange(at, at);
  });
}

async function addImages(files: File[], at: number | null = null): Promise<void> {
  const { body } = parts();
  let pos = at ?? body.selectionStart;
  for (const file of files) {
    if (file.size > 20 * 1024 * 1024) { toast("That image is larger than 20 MB"); continue; }
    try {
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
      const ext = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
      // Pasted screenshots are all called "image.png"; keep real names, time-stamp the anonymous ones.
      const name = /^image\.\w+$/i.test(file.name) || !file.name ? `Pasted image ${stamp}.${ext}` : file.name;
      const saved = await call("add_image", { name, data: await toBase64(file) });
      const text = `![[${saved}]]\n`;
      // A pasted image replaces the selection; a dropped one is inserted at the drop point.
      const end = at === null ? body.selectionEnd : pos;
      setTextKeepingUndo(body, body.value.slice(0, pos) + text + body.value.slice(end), pos + text.length);
      pos += text.length;
    } catch (e) { toast(String(e)); }
  }
}

// ---- links, tags and embeds -------------------------------------------------------------------------

async function followLink(target: string | undefined): Promise<void> {
  if (!target) return; // [[#Heading]] points into this same note
  await flush();
  let id = await call("resolve_link", { target });
  if (!id) { // an unresolved link creates the note, as in Obsidian
    const n = await call("create_note", { book: null, tag: null, status: null });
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

// Takes a picture out of the note text (the file itself stays in attachments). Cmd+Z brings it back.
function removePicture(el: HTMLElement): void {
  const { preview, body } = parts();
  const mine = [...preview.querySelectorAll<HTMLElement>(".embed")].filter((x) => x.dataset.target === el.dataset.target && !x.closest(".embed-body"));
  const r = removeEmbed(body.value, el.dataset.target ?? "", mine.indexOf(el));
  if (!r) { toast("Could not find that picture in the text", true); return; }
  setTextKeepingUndo(body, r.value, r.caret);
  renderPreview(); schedule(); stats();
  toast("Picture removed from the note. The file stays in attachments. Cmd+Z undoes it.");
}

const imageCache = new Map<string, string>();
async function hydrateEmbeds(root: HTMLElement, depth = 0): Promise<void> {
  for (const el of root.querySelectorAll<HTMLElement>(".embed")) {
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

// [[ autocomplete: type [[ and a few letters, then Enter or Tab picks a note.
function autocomplete(): void {
  const { body, popup } = parts();
  const caret = body.selectionStart;
  const before = body.value.slice(0, caret);
  const open = before.lastIndexOf("[[");
  const typed = open === -1 ? null : before.slice(open + 2);
  if (typed === null || /[\]\n]/.test(typed) || typed.includes("|") || typed.includes("#")) return closeAutocomplete();
  const q = typed.toLowerCase();
  ac.items = names.list.filter((n) => n.id !== ed.id && n.title.toLowerCase().includes(q)).slice(0, 8);
  if (!ac.items.length) return closeAutocomplete();
  ac.open = true; ac.index = 0; ac.from = open;
  popup.hidden = false;
  paintAutocomplete();
}
function paintAutocomplete(): void {
  const { popup } = parts();
  popup.replaceChildren(...ac.items.map((n, i) => h("div", { class: "wl-item" + (i === ac.index ? " on" : ""), role: "option", onmousedown: (e) => { e.preventDefault(); acceptAutocomplete(i); } }, n.title)));
}
function closeAutocomplete(): void { ac.open = false; if (ed.built) ed.built.popup.hidden = true; }
function acceptAutocomplete(i: number): void {
  const { body } = parts();
  const item = ac.items[i];
  if (!item) return;
  const caret = body.selectionStart;
  const after = body.value.slice(caret).startsWith("]]") ? 2 : 0; // do not double the closing brackets
  const pos = ac.from + item.title.length + 4;
  closeAutocomplete();
  setTextKeepingUndo(body, body.value.slice(0, ac.from) + "[[" + item.title + "]]" + body.value.slice(caret + after), pos);
}
function handleAutocompleteKey(e: KeyboardEvent): boolean {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { ac.index = (ac.index + (e.key === "ArrowDown" ? 1 : ac.items.length - 1)) % ac.items.length; paintAutocomplete(); }
  else if (e.key === "Enter" || e.key === "Tab") acceptAutocomplete(ac.index);
  else if (e.key === "Escape") closeAutocomplete();
  else return false;
  e.preventDefault();
  e.stopPropagation();
  return true;
}
function paintPin(): void { const { pin } = parts(); pin.setAttribute("aria-pressed", String(ed.pinned)); pin.replaceChildren(icon("star", ed.pinned ? "filled" : "")); }

function setMode(m: Mode): void {
  const p = parts();
  ed.mode = m;
  p.panes.className = "note-panes " + m;
  for (const b of p.modeBtns) b.classList.toggle("on", b.dataset.mode === m);
  if (m !== "edit") renderPreview();
}

function setWide(on: boolean): void {
  ed.wide = on;
  document.body.classList.toggle("note-wide", on);
  const p = parts();
  p.root.classList.toggle("wide", on);
  p.expand.replaceChildren(icon(on ? "minimize-2" : "maximize-2"));
  p.expand.title = p.expand.ariaLabel = on ? "Collapse" : "Expand";
  setMode(on ? "split" : ed.mode === "split" ? "edit" : ed.mode);
}
// Cmd/Ctrl+E: Edit -> Preview (-> Split when the editor is expanded) -> Edit.
export function cycleMode(): void {
  if (ed.id === null) return;
  const order: Mode[] = ed.wide ? ["edit", "split", "view"] : ["edit", "view"];
  setMode(order[(order.indexOf(ed.mode) + 1) % order.length]);
}
export const collapseNote = () => { if (ed.wide) setWide(false); };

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
  const { title, body } = parts();
  try {
    adopt(await call("update_note", { id: ed.id, title: title.value, body: body.value, pinned: ed.pinned }));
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

function renderTags(): void {
  const { tagsBox } = parts();
  const input = h("input", { class: "chip-input", placeholder: "+ tag", "aria-label": "Add tag", autocomplete: "off", maxLength: 80, onkeydown: async (e) => {
    if (e.key !== "Enter" || !input.value.trim()) return;
    e.preventDefault();
    const id = await call("create_tag", { name: input.value });
    if (!ed.tags.includes(id)) await setTags([...ed.tags, id]);
  } });
  tagsBox.replaceChildren(
    ...ed.tags.map((id) => S.tagById.get(id)).filter((t): t is TagView => t !== undefined).map((t) => h("span", { class: "chip tag-chip", vars: { "--c": t.color || "#3b64c9" } }, t.name,
      h("button", { class: "x", title: `Remove ${t.name}`, "aria-label": `Remove ${t.name}`, onclick: () => setTags(ed.tags.filter((x) => x !== t.id)) }, "✕"))),
    ...(ed.trashed ? [] : [input])); // (replaceChildren would turn a null into the text "null")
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
  p.body.value = n.body;
  call("note_names").then((l) => { names.list = l; });
  paintBacklinks(n.backlinks);
  paintLinkedTasks(n.id);
  p.title.readOnly = p.body.readOnly = n.trashed;
  p.root.classList.toggle("is-trashed", n.trashed);
  p.trashBar.hidden = !n.trashed;
  p.pin.hidden = p.trash.hidden = n.trashed;
  disarmPurge();
  renderBookSelect();
  renderTags();
  paintPin();
  setMode(ed.mode);
  stats();
  if (untitled && !n.trashed) requestAnimationFrame(() => p.title.focus());
}

export function noteDetail(id: string): HTMLDivElement[] {
  const p = parts();
  if (ed.id !== id) { ed.id = id; loadNote(id); } else { renderBookSelect(); renderTags(); }
  return [p.root];
}
export const currentNoteId = () => ed.id;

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

export async function emptyTrash() {
  const n = S.side.trash;
  const ok = await ask({ title: "Empty the trash?", text: `${n} note${n === 1 ? "" : "s"} will be deleted permanently.`, ok: "Delete forever", danger: true });
  if (!ok) return;
  await call("empty_trash");
  await reload();
}
