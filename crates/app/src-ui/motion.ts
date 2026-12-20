// Animation preference. Noteforge animates small things (menus, dialogs, page changes) so changes are easier to follow.
// It follows the system's "reduce motion" setting, and the user can also switch animations off here.

import { Fire } from "./flames";

const KEY = "nf.motion";

export const systemReducesMotion = (): boolean => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

export function motionReduced(): boolean {
  try { const v = localStorage.getItem(KEY); if (v === "reduced") return true; if (v === "full") return false; } catch { /* storage unavailable */ }
  return systemReducesMotion();
}

export function setMotionReduced(reduced: boolean): void {
  try { localStorage.setItem(KEY, reduced ? "reduced" : "full"); } catch { /* storage unavailable: just not remembered */ }
  applyMotion();
}

export function applyMotion(): void {
  document.documentElement.dataset.motion = motionReduced() ? "reduced" : "full";
}

/** Sets fire to the card or row with this id: flames climb through it while it chars and crumbles, then a small flame licks the Trash row.
 *  Resolves when the animation is over (at once when animations are off or there is nothing to animate). Function name kept: it is what "move to Trash" calls. */
export async function flyToTrash(id: string): Promise<void> {
  if (motionReduced()) return;
  const el = document.querySelector<HTMLElement>(`.item[data-id="${CSS.escape(id)}"], .task-card[data-id="${CSS.escape(id)}"]`);
  const bin = document.getElementById("nav-trash");
  if (!el) return;
  const r = el.getBoundingClientRect();
  el.style.zIndex = "40";
  el.style.pointerEvents = "none";
  const flames = fireOver(r.left, r.top - 22, r.width, r.height + 26, .3, .4, .35);
  await el.animate(
    [{ filter: "none", opacity: 1, transform: "none" }, { filter: "sepia(1) saturate(3) brightness(.7)", opacity: .9, offset: .4 }, { filter: "sepia(1) brightness(.15)", opacity: 0, transform: "translateY(4px) scale(.97)" }],
    { duration: 480, easing: "ease-in", fill: "forwards" },
  ).finished.catch(() => {});
  flames();
  if (bin) { const b = bin.getBoundingClientRect(); fireOver(b.left + 6, b.top - 8, b.width - 12, b.height + 8, .12, .15, .25); bin.classList.remove("bump"); void bin.offsetWidth; bin.classList.add("bump"); }
}

/** A short burst of flames in a rectangle of the window (a canvas that removes itself). Returns a function that stops it early. */
function fireOver(left: number, top: number, width: number, height: number, scale: number, total: number, amount = 1): () => void {
  const c = document.createElement("canvas");
  c.width = Math.max(8, Math.round(width)); c.height = Math.max(8, Math.round(height));
  Object.assign(c.style, { position: "fixed", left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, pointerEvents: "none", zIndex: "95" });
  c.setAttribute("aria-hidden", "true");
  document.body.appendChild(c);
  let stop = () => {};
  const end = () => { stop(); c.remove(); };
  stop = new Fire(c, total, scale, amount).play(end);
  window.setTimeout(end, 900);
  return () => window.setTimeout(end, 250);
}

const CONFETTI = ["#3fb870", "#f5c542", "#4c9aff", "#ff6b81", "#b48cff", "#ff9f43"];

/** A small burst of confetti from the card or row of a task that has just been completed. Nothing happens when animations are off. */
export function celebrate(id: string): void {
  if (motionReduced()) return;
  const el = document.querySelector<HTMLElement>(`.item[data-id="${CSS.escape(id)}"], .task-card[data-id="${CSS.escape(id)}"]`);
  if (!el) return;
  const r = el.getBoundingClientRect();
  const ox = r.left + Math.min(r.width - 24, Math.max(24, r.width * 0.8)), oy = r.top + 10;
  el.animate([{ transform: "scale(1)" }, { transform: "scale(1.035)", offset: .35 }, { transform: "scale(1)" }], { duration: 420, easing: "cubic-bezier(.3, 1.6, .5, 1)" });
  for (let i = 0; i < 18; i++) {
    const p = document.createElement("i");
    const size = 5 + Math.random() * 5;
    Object.assign(p.style, { position: "fixed", left: `${ox}px`, top: `${oy}px`, width: `${size}px`, height: `${size * (Math.random() < .5 ? 1 : .45)}px`, background: CONFETTI[i % CONFETTI.length], borderRadius: Math.random() < .4 ? "50%" : "1px", pointerEvents: "none", zIndex: "90" });
    p.setAttribute("aria-hidden", "true");
    document.body.appendChild(p);
    const angle = -Math.PI / 2 + (Math.random() - .5) * Math.PI * 1.3; // mostly upwards, fanning out
    const speed = 50 + Math.random() * 90;
    const dx = Math.cos(angle) * speed, dy = Math.sin(angle) * speed;
    p.animate(
      [{ transform: "translate(0,0) rotate(0)", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) rotate(${Math.random() * 360}deg)`, opacity: 1, offset: .45 }, { transform: `translate(${dx * 1.25}px, ${dy + 90}px) rotate(${Math.random() * 720}deg)`, opacity: 0 }],
      { duration: 750 + Math.random() * 350, easing: "cubic-bezier(.2, .6, .4, 1)", fill: "forwards" },
    ).finished.then(() => p.remove(), () => p.remove());
  }
}
