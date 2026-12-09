import { render as renderMarkdown, toggleTask } from "./markdown.js";

const { invoke } = window.__TAURI__.core;
const $ = (id) => document.getElementById(id);
const els = {
  search: $("search"), list: $("list"), editor: $("editor"), empty: $("empty"), title: $("title"),
  body: $("body"), preview: $("preview"), pin: $("pin"), mode: $("mode"), del: $("delete"), status: $("status"),
};

let currentId = null;
let pinned = false;
let previewing = false;
let saveTimer = null;
let dirty = false;
let armTimer = null;

const narrow = window.matchMedia("(max-width: 700px)");

// On small screens the list and the editor are separate screens; this switches between them.
function showScreen(editor) {
  document.body.classList.toggle("show-editor", editor);
}

function setStatus(text, isError = false) {
  els.status.textContent = text;
  els.status.classList.toggle("error", isError);
}

async function call(cmd, args) {
  try {
    return await invoke(cmd, args);
  } catch (e) {
    setStatus(String(e), true);
    throw e;
  }
}

// ---- list ---------------------------------------------------------------------------------------

function when(ms) {
  const d = new Date(ms);
  const today = new Date();
  return d.toDateString() === today.toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString();
}

async function refreshList() {
  const notes = await call("list_notes", { query: els.search.value });
  els.list.replaceChildren();
  if (notes.length === 0) {
    const li = document.createElement("li");
    li.className = "none";
    li.textContent = els.search.value.trim() ? "No matching notes" : "No notes yet";
    els.list.append(li);
    return;
  }
  for (const n of notes) {
    const li = document.createElement("li");
    li.dataset.id = n.id;
    if (n.id === currentId) li.classList.add("selected");
    const t = document.createElement("div");
    t.className = "t" + (n.title ? "" : " untitled");
    t.textContent = (n.pinned ? "📌 " : "") + (n.title || "Untitled");
    const p = document.createElement("div");
    p.className = "p";
    p.textContent = n.preview;
    const m = document.createElement("div");
    m.className = "meta";
    m.textContent = when(n.updated_ms);
    li.append(t, p, m);
    li.addEventListener("click", () => select(n.id));
    els.list.append(li);
  }
}

// ---- editor -------------------------------------------------------------------------------------

function showEditor(show) {
  els.editor.hidden = !show;
  els.empty.hidden = show;
}

function renderPreview() {
  els.preview.innerHTML = renderMarkdown(els.body.value);
}

function setPreviewing(on) {
  previewing = on;
  if (on) renderPreview();
  els.preview.hidden = !on;
  els.body.hidden = on;
  els.mode.textContent = on ? "Edit" : "Preview";
  (on ? els.preview : els.body).focus?.();
}

function setPinned(on) {
  pinned = on;
  els.pin.setAttribute("aria-pressed", String(on));
}

function disarmDelete() {
  clearTimeout(armTimer);
  els.del.classList.remove("armed");
  els.del.textContent = "Delete";
}

async function select(id) {
  await flush();
  disarmDelete();
  const note = await call("get_note", { id });
  currentId = note.id;
  els.title.value = note.title;
  els.body.value = note.body;
  setPinned(note.pinned);
  setPreviewing(false);
  setStatus("");
  showEditor(true);
  showScreen(true);
  await refreshList();
  if (!note.title && !note.body) els.title.focus();
}

async function newNote() {
  await flush();
  const note = await call("create_note");
  await select(note.id);
  els.title.focus();
}

function scheduleSave() {
  dirty = true;
  setStatus("Editing…");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 400);
}

// Writes pending edits now. Safe to call at any time; does nothing if there is nothing to save.
async function flush() {
  clearTimeout(saveTimer);
  if (!dirty || currentId === null) return;
  dirty = false;
  try {
    await invoke("update_note", { id: currentId, title: els.title.value, body: els.body.value, pinned });
    setStatus("Saved");
    await refreshList();
  } catch (e) {
    dirty = true; // keep the edit and let the next change retry
    setStatus("Could not save: " + e, true);
  }
}

async function deleteCurrent() {
  if (currentId === null) return;
  if (!els.del.classList.contains("armed")) {
    els.del.classList.add("armed");
    els.del.textContent = "Click again to delete";
    armTimer = setTimeout(disarmDelete, 3000);
    return;
  }
  disarmDelete();
  const id = currentId;
  dirty = false;
  clearTimeout(saveTimer);
  await call("delete_note", { id });
  currentId = null;
  const rest = await call("list_notes", { query: els.search.value });
  if (rest.length > 0 && !narrow.matches) await select(rest[0].id);
  else { showEditor(false); showScreen(false); await refreshList(); }
}

async function goBack() {
  await flush();
  showScreen(false);
}

// ---- wiring -------------------------------------------------------------------------------------

els.title.addEventListener("input", scheduleSave);
els.body.addEventListener("input", scheduleSave);
els.pin.addEventListener("click", () => { setPinned(!pinned); dirty = true; flush(); });
els.mode.addEventListener("click", () => setPreviewing(!previewing));
els.del.addEventListener("click", deleteCurrent);
$("back").addEventListener("click", goBack);
$("new").addEventListener("click", newNote);
$("new-empty").addEventListener("click", newNote);

let searchTimer = null;
els.search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(refreshList, 120);
});

// Preview: tick a checkbox to update the source text; never let a link navigate the app window.
els.preview.addEventListener("change", (e) => {
  const box = e.target;
  if (box.matches('input[type="checkbox"][data-line]')) {
    els.body.value = toggleTask(els.body.value, Number(box.dataset.line));
    renderPreview();
    scheduleSave();
  }
});
els.preview.addEventListener("click", (e) => { if (e.target.closest("a")) e.preventDefault(); });

document.addEventListener("keydown", (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  const k = e.key.toLowerCase();
  if (k === "n") { e.preventDefault(); newNote(); }
  else if (k === "e" && currentId !== null) { e.preventDefault(); setPreviewing(!previewing); }
  else if (k === "f") { e.preventDefault(); els.search.focus(); els.search.select(); }
});

// Save when the window loses focus or is hidden, in case the user quits right after typing.
window.addEventListener("blur", flush);
document.addEventListener("visibilitychange", () => { if (document.hidden) flush(); });

(async function init() {
  const notes = await call("list_notes", { query: "" });
  // Wide: open the latest note. Narrow: start on the list so the user picks one.
  if (notes.length > 0 && !narrow.matches) await select(notes[0].id);
  else { showEditor(false); await refreshList(); }
})();
