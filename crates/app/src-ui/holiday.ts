// The holiday look: a Santa hat on the logo and a little snow on the lock page, from 1 December to 6 January.
// It can be switched off in Settings > Appearance. Plain decoration: nothing changes in how the app works.

const KEY = "nf.holiday"; // "off" = never, "on" = always, anything else = in season

/** Is the holiday season (1 December to 6 January)? */
export function inSeason(d: Date = new Date()): boolean {
  return d.getMonth() === 11 || (d.getMonth() === 0 && d.getDate() <= 6);
}

export function holidayPref(): "auto" | "off" | "on" {
  try { const v = localStorage.getItem(KEY); return v === "off" || v === "on" ? v : "auto"; } catch { return "auto"; }
}

/** Whether the decorations show now (the browser preview can force them with ?holiday). */
export function holidayOn(): boolean {
  if (!window.__TAURI__ && location.search.includes("holiday")) return true;
  const p = holidayPref();
  return p === "on" || (p === "auto" && inSeason());
}

export function applyHoliday(): void {
  if (holidayOn()) document.documentElement.dataset.holiday = "on"; else delete document.documentElement.dataset.holiday;
}

/** Settings: true shows them in season (default), false never. */
export function setHolidayEnabled(on: boolean): void {
  try { if (on) localStorage.removeItem(KEY); else localStorage.setItem(KEY, "off"); } catch { /* not saved: stays as it was */ }
  applyHoliday();
}
export const holidayEnabled = (): boolean => holidayPref() !== "off";
