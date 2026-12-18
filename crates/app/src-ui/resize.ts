// Draggable dividers between the sidebar, the page and the side panel. Widths are CSS variables on <body>
// (--w-side, --w-rail, --w-rail-note) and are remembered between runs.

export const LIMITS = { side: { min: 200, max: 520, def: 262 }, rail: { min: 280, max: 900, def: 380 }, note: { min: 360, max: 1100, def: 540 } } as const;
type Which = keyof typeof LIMITS;

/** Keeps a width inside its limits and leaves the page at least `pageMin` pixels. */
export function clampWidth(which: Which, want: number, windowWidth: number, others: number, pageMin = 320): number {
  const { min, max } = LIMITS[which];
  const room = windowWidth - others - pageMin - 48; // 48 = frame padding and gaps
  return Math.round(Math.max(min, Math.min(want, max, Math.max(min, room))));
}

const VARS: Record<Which, string> = { side: "--w-side", rail: "--w-rail", note: "--w-rail-note" };
const KEYS: Record<Which, string> = { side: "nf.w.side", rail: "nf.w.rail", note: "nf.w.note" };

const current = (which: Which): number => parseFloat(document.body.style.getPropertyValue(VARS[which])) || LIMITS[which].def;
function apply(which: Which, px: number, save: boolean) {
  const others = which === "side" ? (document.body.classList.contains("rail-hidden") ? 0 : current(railKind())) : (document.body.classList.contains("sidebar-hidden") ? 0 : current("side"));
  const w = clampWidth(which, px, window.innerWidth, others);
  document.body.style.setProperty(VARS[which], w + "px");
  if (save) { try { localStorage.setItem(KEYS[which], String(w)); } catch { /* not remembered */ } }
}
const railKind = (): Which => (document.body.classList.contains("has-note") ? "note" : "rail");

export function initResize(frame: HTMLElement) {
  initPanes(frame);
  for (const which of ["side", "rail", "note"] as const) {
    const saved = Number(localStorage.getItem(KEYS[which]));
    if (saved) document.body.style.setProperty(VARS[which], clampWidth(which, saved, window.innerWidth, 0) + "px");
  }

  const make = (side: "left" | "right", label: string, kind: () => Which) => {
    const el = document.createElement("div");
    el.className = "resizer resizer-" + (side === "left" ? "side" : "rail");
    el.setAttribute("role", "separator"); el.setAttribute("aria-orientation", "vertical"); el.tabIndex = 0;
    el.setAttribute("aria-label", label); el.title = "Drag to resize. Double-click to reset.";
    const grow = (dx: number) => (side === "left" ? dx : -dx); // dragging right grows the sidebar, shrinks the panel
    el.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      const which = kind(), startX = e.clientX, start = current(which);
      el.setPointerCapture(e.pointerId);
      document.body.classList.add("resizing");
      const move = (m: PointerEvent) => apply(which, start + grow(m.clientX - startX), false);
      const up = () => {
        el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
        document.body.classList.remove("resizing");
        apply(which, current(which), true);
      };
      el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    });
    el.addEventListener("dblclick", () => { const which = kind(); document.body.style.removeProperty(VARS[which]); try { localStorage.removeItem(KEYS[which]); } catch { /* ignore */ } });
    el.addEventListener("keydown", (e) => {
      const step = e.shiftKey ? 48 : 16, which = kind();
      const dir = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
      if (!dir) return;
      e.preventDefault();
      apply(which, current(which) + grow(dir * step), true);
    });
    frame.append(el);
  };
  make("left", "Resize sidebar", () => "side");
  make("right", "Resize side panel", railKind);
}

// ---- collapsing panes ----------------------------------------------------------------------------------
// Each pane can be hidden and brought back: from the top bar, or from the small tab left at its edge.

export type Pane = "side" | "page" | "rail";
const CLASS: Record<Pane, string> = { side: "sidebar-hidden", page: "page-hidden", rail: "rail-hidden" };
const BUTTON: Record<Pane, string> = { side: "tb-side", page: "tb-page", rail: "tb-rail" };
const NAME: Record<Pane, string> = { side: "sidebar", page: "page", rail: "side panel" };
const ID: Record<Pane, string> = { side: "sidebar", page: "page", rail: "rail" };
const closing = new Set<Pane>();
const hidden = (p: Pane) => document.body.classList.contains(CLASS[p]);

/** Paints the top-bar buttons and edge tabs, and remembers which panes are hidden. */
export function syncPanes() {
  for (const p of ["side", "page", "rail"] as const) {
    document.getElementById(BUTTON[p])?.setAttribute("aria-pressed", String(!hidden(p)));
    const tab = document.querySelector<HTMLElement>(".pane-tab-" + p);
    if (tab) tab.hidden = !hidden(p) || (p === "page" && document.body.classList.contains("note-wide"));
  }
  try { localStorage.setItem("nf.hidden", JSON.stringify(["side", "page", "rail"].filter((p) => hidden(p as Pane)))); } catch { /* not remembered */ }
}

export function showPane(p: Pane) { if (typeof document === "undefined") return; document.body.classList.remove(CLASS[p]); syncPanes(); }

/** Hides or shows a pane. The last visible pane cannot be hidden, so the window is never empty. */
export function togglePane(p: Pane): boolean {
  if (hidden(p)) { showPane(p); return true; }
  const others = (["side", "page", "rail"] as const).filter((x) => x !== p && !hidden(x));
  if (!others.length) return false;
  const el = document.getElementById(ID[p]);
  if (!el || closing.has(p)) return true;
  // Slide and fade the pane out first, then hide it (right away when animations are off).
  const done = () => { if (!closing.delete(p)) return; el.classList.remove("pane-closing"); document.body.classList.add(CLASS[p]); syncPanes(); };
  closing.add(p);
  el.classList.add("pane-closing");
  el.addEventListener("animationend", done, { once: true });
  setTimeout(done, 220);
  return true;
}

export function initPanes(frame: HTMLElement) {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem("nf.hidden") ?? "[]");
    if (Array.isArray(saved)) for (const p of ["side", "page", "rail"] as const) if (saved.includes(p)) document.body.classList.add(CLASS[p]);
  } catch { /* ignore a damaged value */ }
  for (const p of ["side", "page", "rail"] as const) {
    const tab = document.createElement("button");
    tab.type = "button"; tab.hidden = true;
    tab.className = "pane-tab pane-tab-" + p;
    tab.title = tab.ariaLabel = "Show the " + NAME[p];
    tab.textContent = p === "rail" ? "‹" : "›";
    tab.addEventListener("click", () => showPane(p));
    frame.append(tab);
  }
  syncPanes();
}
