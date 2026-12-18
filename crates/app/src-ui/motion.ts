// Animation preference. Noteforge animates small things (menus, dialogs, page changes) so changes are easier to follow.
// It follows the system's "reduce motion" setting, and the user can also switch animations off here.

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

/** Flies the card or row with this id into the sidebar's Trash row and shrinks it away, so it is clear where it went.
 *  Resolves when the animation is over (at once when animations are off or there is nothing to animate). */
export async function flyToTrash(id: string): Promise<void> {
  if (motionReduced()) return;
  const el = document.querySelector<HTMLElement>(`.item[data-id="${CSS.escape(id)}"], .task-card[data-id="${CSS.escape(id)}"]`);
  const bin = document.getElementById("nav-trash");
  if (!el || !bin) return;
  const a = el.getBoundingClientRect(), b = bin.getBoundingClientRect();
  const dx = b.left + 20 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
  el.style.zIndex = "40";
  el.style.pointerEvents = "none";
  await el.animate(
    [{ transform: "none", opacity: 1 }, { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 24}px) scale(.6)`, opacity: .9, offset: .5 }, { transform: `translate(${dx}px, ${dy}px) scale(.08)`, opacity: 0 }],
    { duration: 380, easing: "cubic-bezier(.5, 0, .75, .4)", fill: "forwards" },
  ).finished.catch(() => {});
  bin.classList.remove("bump"); void bin.offsetWidth; bin.classList.add("bump");
}
