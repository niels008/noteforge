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
