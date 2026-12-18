// A meeting note keeps its transcript under "## Transcript" as lines `**MM:SS** [Me: |Them: ]text` (crates/meet summary.rs).
// This reads them back for the chat-style Transcript view.

export interface Line { at: number; who: "me" | "them" | null; text: string }
export interface Turn { who: Line["who"]; start: number; lines: string[] }

const LINE = /^\*\*(\d+):(\d{2})\*\*\s*(?:(Me|Them):\s*)?(.*)$/;

export function hasTranscript(body: string): boolean {
  return /^## Transcript\s*$/m.test(body);
}

export function parseTranscript(body: string): Line[] {
  const at = body.search(/^## Transcript\s*$/m);
  if (at < 0) return [];
  const out: Line[] = [];
  for (const raw of body.slice(at).split("\n").slice(1)) {
    const m = LINE.exec(raw.trim());
    if (!m || !m[4]) continue;
    out.push({ at: Number(m[1]) * 60 + Number(m[2]), who: m[3] === "Me" ? "me" : m[3] === "Them" ? "them" : null, text: m[4].trim() });
  }
  return out;
}

/** Consecutive lines by the same speaker become one bubble. */
export function turns(lines: Line[]): Turn[] {
  const out: Turn[] = [];
  for (const l of lines) {
    const last = out[out.length - 1];
    if (last && last.who === l.who) last.lines.push(l.text);
    else out.push({ who: l.who, start: l.at, lines: [l.text] });
  }
  return out;
}

export const minuteLabel = (s: number): string => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
