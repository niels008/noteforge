// Auto-lock: after some minutes without use the app locks itself (Touch ID needed again). Pure helpers first.
export const AUTOLOCK_CHOICES = [0, 5, 15, 30, 60] as const; // minutes; 0 = never
export const DEFAULT_AUTOLOCK = 15;
const KEY = "autolock-min";

export function clampAutolock(v: unknown): number {
  const n = Number(v);
  return (AUTOLOCK_CHOICES as readonly number[]).includes(n) ? n : DEFAULT_AUTOLOCK;
}

/** True when the person has been idle long enough. Never while a call is being recorded or the setting is off. */
export function shouldLock(idleMs: number, minutes: number, busy: boolean): boolean {
  return minutes > 0 && !busy && idleMs >= minutes * 60_000;
}

export function getAutolock(): number {
  try { const s = localStorage.getItem(KEY); return s === null ? DEFAULT_AUTOLOCK : clampAutolock(s); } catch { return DEFAULT_AUTOLOCK; }
}
export function setAutolock(min: number): void {
  try { localStorage.setItem(KEY, String(clampAutolock(min))); } catch { /* storage unavailable: keep the default */ }
}

/** Watches for input; calls `lock` once when the idle time is up. `busy` says whether locking must wait (recording). */
export function startAutolock(lock: () => void, busy: () => Promise<boolean>): void {
  let last = Date.now();
  const seen = () => { last = Date.now(); };
  for (const ev of ["pointerdown", "pointermove", "keydown", "wheel", "focus"]) window.addEventListener(ev, seen, { passive: true });
  let fired = false;
  setInterval(() => {
    void (async () => {
      if (fired || !shouldLock(Date.now() - last, getAutolock(), false)) return;
      if (await busy().catch(() => true)) { last = Date.now(); return; } // recording: ask again later
      fired = true; lock();
    })();
  }, 15_000);
}
