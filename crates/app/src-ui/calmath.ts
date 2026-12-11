// The arithmetic behind dragging on the calendar grid, kept free of the DOM so it can be tested.
// All values are minutes since midnight; SNAP is the grid step.

export const SNAP = 15;
export const DAY_MIN = 24 * 60;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));
export const snap = (m: number): number => Math.round(m / SNAP) * SNAP;

// A plain click picks one hour starting at the half hour above the pointer.
export function clickRange(at: number): { from: number; to: number } {
  const from = clamp(Math.floor(at / 30) * 30, 0, DAY_MIN - 60);
  return { from, to: from + 60 };
}

// Pressing at `origin` and dragging to `current` selects the span between them, in either direction,
// snapped outwards to the grid and at least one step long.
export function dragRange(origin: number, current: number): { from: number; to: number } {
  const from = clamp(Math.floor(Math.min(origin, current) / SNAP) * SNAP, 0, DAY_MIN - SNAP);
  const to = clamp(Math.ceil(Math.max(origin, current) / SNAP) * SNAP, from + SNAP, DAY_MIN);
  return { from, to };
}

// Moving an event by `delta` minutes keeps its length and stays inside the day.
export function moveRange(start: number, end: number, delta: number): { start: number; end: number } {
  const dur = end - start;
  const s = clamp(snap(start + delta), 0, DAY_MIN - dur);
  return { start: s, end: s + dur };
}

// Dragging the bottom edge changes only the end: at least one step after the start, at most midnight.
export function resizeEnd(start: number, end: number, delta: number): number {
  return clamp(snap(end + delta), start + SNAP, DAY_MIN);
}

// An event without an end time is shown as 30 minutes long.
export const shownEnd = (start: number, end: number | null | undefined): number => Math.max(end ?? start + 30, start + SNAP);
