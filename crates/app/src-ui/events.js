// Events: the detail panel (the Events page itself is the agenda list from tasks.js).

import { defaultEnd } from "./quickadd.js";
import { closeItem } from "./nav.js";
import { S, reload } from "./store.js";
import { ask, call, h } from "./ui.js";

const inputFrom = (e, over = {}) => ({ title: e.title, notes: e.notes, date: e.date, start: e.start, end: e.end, book: e.book, tags: e.tags, ...over });

export async function saveEvent(e, patch, from = "") {
  await call("update_event", { id: e.id, input: inputFrom(e, patch) });
  await reload(from);
}

export function eventDetail(id) {
  const e = S.events.find((x) => x.id === id);
  if (!e) return [h("div", { class: "empty-note" }, "This event no longer exists.")];
  const cur = { ...e };
  let timer = null;
  const save = (patch, immediate = true) => {
    Object.assign(cur, patch);
    clearTimeout(timer);
    const run = () => saveEvent(e, patch.title !== undefined || patch.notes !== undefined ? { title: cur.title, notes: cur.notes } : patch, "detail");
    if (immediate) run(); else timer = setTimeout(run, 400);
  };
  const title = h("input", { class: "detail-title", value: e.title, placeholder: "Event title", "aria-label": "Title", oninput: () => save({ title: title.value }, false) });
  const date = h("input", { type: "date", value: e.date, required: true, "aria-label": "Date", onchange: () => date.value && save({ date: date.value }) });
  const start = h("input", { type: "time", value: e.start ?? "", "aria-label": "Start", onchange: () => {
    // Moving or clearing the start keeps the end valid: no start means no end.
    if (!start.value) save({ start: null, end: null });
    else save({ start: start.value, end: e.end && e.end >= start.value ? e.end : defaultEnd(start.value) });
  } });
  const end = h("input", { type: "time", value: e.end ?? "", disabled: !e.start, "aria-label": "End", onchange: () => save({ end: end.value && end.value >= e.start ? end.value : null }) });
  const tagInput = h("input", { class: "chip-input", placeholder: "+ tag", "aria-label": "Add tag", onkeydown: async (ev) => {
    if (ev.key !== "Enter" || !ev.target.value.trim()) return;
    ev.preventDefault();
    const tid = await call("create_tag", { name: ev.target.value });
    if (!e.tags.includes(tid)) await save({ tags: [...e.tags, tid] });
  } });
  const notes = h("textarea", { class: "detail-notes", placeholder: "Write a note…", value: e.notes, rows: 5, "aria-label": "Notes", oninput: () => save({ notes: notes.value }, false) });
  return [
    h("div", { class: "detail-top" }, h("span", { class: "dot-red big" }), h("span", { class: "spacer" }),
      h("button", { class: "round-sm", title: "Close", "aria-label": "Close", onclick: closeItem }, "✕")),
    title,
    h("div", { class: "field-row" }, date, start, end),
    h("label", { class: "field" }, h("span", {}, "Folder"),
      h("select", { "aria-label": "Folder", onchange: (ev) => save({ book: ev.target.value || null }) },
        [h("option", { value: "" }, "No folder"), ...S.side.books.map((b) => h("option", { value: b.id, selected: b.id === e.book }, b.name))])),
    h("div", { class: "chips-edit" }, e.tags.map((tid) => S.tagById.get(tid)).filter(Boolean).map((tg) =>
      h("span", { class: "chip tag-chip", vars: { "--c": tg.color || "#3b64c9" } }, tg.name,
        h("button", { class: "x", title: `Remove ${tg.name}`, "aria-label": `Remove ${tg.name}`, onclick: () => save({ tags: e.tags.filter((x) => x !== tg.id) }) }, "✕"))), tagInput),
    notes,
    h("button", { class: "danger-btn", onclick: async () => {
      const ok = await ask({ title: `Delete "${e.title || "Untitled"}"?`, ok: "Delete", danger: true });
      if (!ok) return;
      await call("delete_event", { id: e.id });
      closeItem();
      await reload();
    } }, "Delete event"),
  ];
}
