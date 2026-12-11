// Interface size. The whole window is scaled with the webview's native zoom (like Cmd+minus in a
// browser), so layout, pointer maths and text all stay consistent. Pure helpers first, then the glue.

export const DEFAULT_ZOOM = 0.85;
export const MIN_ZOOM = 0.6;
export const MAX_ZOOM = 1.4;
const STEP = 0.05;

export function clampZoom(z: unknown): number {
  const n = Number(z);
  if (!Number.isFinite(n)) return DEFAULT_ZOOM;
  return Math.round(Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, n)) * 100) / 100;
}

export function stepZoom(z: number, dir: number): number {
  return clampZoom(Math.round((clampZoom(z) + dir * STEP) * 100) / 100);
}

export function savedZoom(storage: Pick<Storage, "getItem">): number {
  const v = storage.getItem("nf.zoom");
  return v === null ? DEFAULT_ZOOM : clampZoom(v);
}

let current = DEFAULT_ZOOM;
export const getZoom = (): number => current;

// Applies and remembers a zoom level. The top bar compensates, because the macOS window buttons keep
// their size while everything else scales.
export async function setZoom(z: number): Promise<number> {
  current = clampZoom(z);
  document.documentElement.style.setProperty("--zoom", String(current));
  try { localStorage.setItem("nf.zoom", String(current)); } catch { /* storage unavailable: just not remembered */ }
  await window.__TAURI__?.webview?.getCurrentWebview().setZoom(current);
  return current;
}
