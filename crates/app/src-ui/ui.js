// Small UI helpers shared by every page. `h` builds DOM with text nodes only, never innerHTML, so
// titles and names that arrive from other devices can never inject markup.

import { GLYPHS, icon } from "./icons.js";

export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k === "vars") for (const [name, value] of Object.entries(v)) el.style.setProperty(name, value);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on")) el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === "for") el.htmlFor = v;
    else if (k in el && k !== "list" && k !== "form") el[k] = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(kid.nodeType ? kid : typeof kid === "string" && GLYPHS[kid] ? icon(GLYPHS[kid]) : document.createTextNode(String(kid)));
  }
  return el;
}

export const $ = (id) => document.getElementById(id);

const { invoke } = window.__TAURI__.core;
let statusEl = null;
export function setStatusElement(el) { statusEl = el; }

export function toast(text, isError = false) {
  if (!statusEl) return;
  statusEl.textContent = text;
  statusEl.classList.toggle("error", isError);
  statusEl.classList.toggle("show", Boolean(text));
  clearTimeout(toast.timer);
  if (text) toast.timer = setTimeout(() => statusEl.classList.remove("show"), isError ? 6000 : 1800);
}

// Calls the backend; failures are shown to the user and rethrown so callers can stop.
export async function call(cmd, args) {
  try {
    return await invoke(cmd, args);
  } catch (e) {
    toast(String(e), true);
    throw e;
  }
}

// ---- dialogs: window.prompt and confirm are not available in the webview -------------------------

export function ask({ title, text = "", value = null, ok = "OK", danger = false }) {
  const dlg = $("dlg"), input = $("dlg-input");
  return new Promise((resolve) => {
    $("dlg-title").textContent = title;
    $("dlg-text").textContent = text;
    $("dlg-text").hidden = !text;
    input.hidden = value === null;
    input.value = value ?? "";
    $("dlg-ok").textContent = ok;
    $("dlg-ok").classList.toggle("danger-fill", danger);
    let result = null;
    const done = () => { dlg.removeEventListener("close", done); resolve(result); };
    dlg.addEventListener("close", done);
    $("dlg-form").onsubmit = () => { result = value === null ? true : input.value.trim() || null; };
    $("dlg-cancel").onclick = () => dlg.close();
    dlg.showModal();
    if (value !== null) { input.focus(); input.select(); } else $("dlg-ok").focus();
  });
}

// ---- colours for tags ---------------------------------------------------------------------------

const PALETTE = ["#2e8b57", "#3b64c9", "#8a4fd0", "#d9822b", "#c2415c", "#0f8b8d", "#7a6a2f"];
export function tagColor(tag) {
  if (tag.color) return tag.color;
  let n = 0;
  for (const ch of tag.name) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[n % PALETTE.length];
}

export function tagChip(tag, extra = {}) {
  return h("span", { class: "chip tag-chip", vars: { "--c": tagColor(tag) }, ...extra }, tag.name);
}

// ---- icons: plain characters, so there is nothing to load -----------------------------------------

// Navigation icons (Lucide). Each read makes a fresh element, so one icon can be used in several places.
const NAV_ICONS = { today: "sun", upcoming: "calendar-days", calendar: "calendar", notes: "file-text", tasks: "square-check-big", events: "calendar-clock", folder: "folder", tag: "tag", trash: "trash-2", star: "star", fire: "flame", graph: "network", secrets: "lock-keyhole" };
export const ICON = Object.fromEntries(Object.entries(NAV_ICONS).map(([k, v]) => [k, null]));
for (const [k, v] of Object.entries(NAV_ICONS)) Object.defineProperty(ICON, k, { get: () => icon(v), enumerable: true });
