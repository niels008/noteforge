// Carrying a conversation from the assistant drawer over to the Ask page ("Open in Ask"). Kept in memory for one hand-off only; the chat is never saved.

import type { AskSource } from "./bindings/AskSource";
import type { AskTurn } from "./bindings/AskTurn";

/** A turn as handed over: the text, the sources it cited and what Claude looked up. */
export type HandedTurn = AskTurn & { sources?: AskSource[]; steps?: string[] };
let pending: HandedTurn[] | null = null;
export const handOff = (turns: HandedTurn[]): void => { pending = turns.map((t) => ({ role: t.role, text: t.text, sources: t.sources, steps: t.steps })); };
/** The conversation waiting for the Ask page, once. */
export const takeHandOff = (): HandedTurn[] | null => { const t = pending; pending = null; return t; };

/** "Searched your notes", "Searched your notes", "Read a note" -> "Searched your notes ×2", "Read a note". */
export function summarizeSteps(steps: readonly string[]): string[] {
  const out: { text: string; n: number }[] = [];
  for (const s of steps) {
    const last = out[out.length - 1];
    if (last && last.text === s) last.n++; else out.push({ text: s, n: 1 });
  }
  return out.map((o) => (o.n > 1 ? `${o.text} ×${o.n}` : o.text));
}
