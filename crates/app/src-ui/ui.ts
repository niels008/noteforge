// Small UI helpers shared by every page. `h` builds DOM with text nodes only, never innerHTML, so
// titles and names that arrive from other devices can never inject markup.

import type { CallArgs, CommandName, Result } from "./api";
import { GLYPHS, icon } from "./icons";

type Child = Node | string | number | boolean | null | undefined | Child[];

/** Handlers are typed per event: `onkeydown` receives a KeyboardEvent, `onclick` a MouseEvent, and so on. */
type Handlers = { [K in keyof HTMLElementEventMap as `on${K}`]?: ((e: HTMLElementEventMap[K]) => void) | null };
export type Props = Handlers & {
  class?: string;
  vars?: Record<string, string>;
  dataset?: Record<string, string>;
  [attribute: string]: unknown;
};

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = String(v);
    else if (k === "vars") for (const [name, value] of Object.entries(v as Record<string, string>)) el.style.setProperty(name, value);
    else if (k === "dataset") Object.assign(el.dataset, v);
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v as EventListener);
    else if (k === "for") (el as HTMLLabelElement).htmlFor = String(v);
    else if (k in el && k !== "list" && k !== "form") (el as unknown as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const kid of (kids as unknown[]).flat(Infinity) as Exclude<Child, Child[]>[]) {
    if (kid === null || kid === undefined || kid === false) continue;
    el.append(typeof kid === "object" ? kid : typeof kid === "string" && kid in GLYPHS ? icon(GLYPHS[kid]) : document.createTextNode(String(kid)));
  }
  return el;
}

/** An element of the page by id. It must exist: a missing one is a bug in index.html, so this throws. */
export function $<T extends HTMLElement = HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing from index.html`);
  return el as T;
}

const tauri = window.__TAURI__;
let statusEl: HTMLElement | null = null;
let statusTimer: ReturnType<typeof setTimeout> | undefined;
export function setStatusElement(el: HTMLElement) { statusEl = el; }

export function toast(text: string, isError = false) {
  const el = statusEl;
  if (!el) return;
  el.textContent = text;
  el.classList.toggle("error", isError);
  el.classList.toggle("show", Boolean(text));
  clearTimeout(statusTimer);
  if (text) statusTimer = setTimeout(() => el.classList.remove("show"), isError ? 6000 : 1800);
}

// Calls a backend command. The command name, its arguments and the result are all checked against api.ts.
// Failures are shown to the user and rethrown so callers can stop.
export async function call<K extends CommandName>(cmd: K, ...rest: CallArgs<K>): Promise<Result<K>> {
  try {
    if (!tauri) throw new Error("not running inside the Noteforge app");
    return (await tauri.core.invoke(cmd, rest[0] as Record<string, unknown> | undefined)) as Result<K>;
  } catch (e) {
    toast(String(e), true);
    throw e;
  }
}

// ---- dialogs: window.prompt and confirm are not available in the webview -------------------------
// The dialog itself is the DialogHost React component; `ask` hands it a question and waits for the answer.

export type AskOptions = { title: string; text?: string; ok?: string; danger?: boolean };
type AnyAsk = AskOptions & { value?: string | null };
type Asker = (o: AnyAsk) => Promise<boolean | string | null>;
let asker: Asker | null = null;
let dialogIsOpen = false;
export const setAsker = (fn: Asker | null) => { asker = fn; };
export const setDialogOpen = (open: boolean) => { dialogIsOpen = open; };
/** True while a question dialog is on screen (keyboard shortcuts stay quiet then). */
export const dialogOpen = (): boolean => dialogIsOpen;

/** A yes/no question: true when confirmed, false when cancelled. */
export function ask(o: AskOptions & { value?: null }): Promise<boolean>;
/** A question with a text box: the trimmed text, or null when cancelled or left empty. */
export function ask(o: AskOptions & { value: string }): Promise<string | null>;
export function ask(o: AnyAsk): Promise<boolean | string | null> {
  if (!asker) return Promise.reject(new Error("the dialog host is not mounted"));
  return asker(o);
}

// ---- colours for tags ---------------------------------------------------------------------------

const PALETTE = ["#2e8b57", "#3b64c9", "#8a4fd0", "#d9822b", "#c2415c", "#0f8b8d", "#7a6a2f"];
export function tagColor(tag: { name: string; color?: string | null }): string {
  if (tag.color) return tag.color;
  let n = 0;
  for (const ch of tag.name) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[n % PALETTE.length];
}

export function tagChip(tag: { name: string; color?: string | null }, extra: Props = {}) {
  return h("span", { class: "chip tag-chip", vars: { "--c": tagColor(tag) }, ...extra }, tag.name);
}

// ---- navigation icons ---------------------------------------------------------------------------

// Navigation icons (Lucide). Each read makes a fresh element, so one icon can be used in several places.
export const NAV_ICONS = { today: "sun", upcoming: "calendar-days", calendar: "calendar", notes: "file-text", tasks: "square-check-big", events: "calendar-clock", folder: "folder", tag: "tag", trash: "trash-2", star: "star", fire: "flame", graph: "network", secrets: "lock-keyhole", meetings: "mic", ask: "sparkles", brief: "bell", product: "lightbulb" } as const;
export const ICON = {} as { readonly [K in keyof typeof NAV_ICONS]: SVGSVGElement };
for (const [k, v] of Object.entries(NAV_ICONS)) Object.defineProperty(ICON, k, { get: () => icon(v), enumerable: true });
