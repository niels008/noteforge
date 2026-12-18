// The assistant never changes anything itself. When it writes text or suggests tasks it uses a fixed format, and this turns the
// reply into parts the window shows as buttons (Insert, Replace, Create…): a ```draft fenced block, and `TASK: title | YYYY-MM-DD` lines.

export interface Reply { prose: string; drafts: string[]; tasks: { title: string; due: string | null }[] }

export function parseReply(text: string): Reply {
  const drafts: string[] = [];
  // a block that is still being written (no closing fence yet) counts as a draft, so it never flashes up as prose
  let rest = text.replace(/```draft[^\n]*\n([\s\S]*?)(?:```|$)/g, (_, body: string) => { const t = body.replace(/\s+$/, ""); if (t.trim()) drafts.push(t); return "\n"; });
  const tasks: Reply["tasks"] = [];
  rest = rest.replace(/^[ \t]*(?:[-*][ \t]*)?TASK:[ \t]*(.+?)[ \t]*(?:\|[ \t]*(\d{4}-\d{2}-\d{2}))?[ \t]*$/gm, (_, title: string, due?: string) => {
    const t = title.replace(/[|\s]+$/, "").trim();
    if (t) tasks.push({ title: t.slice(0, 300), due: due ?? null });
    return "";
  });
  return { prose: rest.replace(/\n{3,}/g, "\n\n").trim(), drafts, tasks };
}

/** A title for a note made from a draft: its first heading or first line, without Markdown marks. */
export function draftTitle(draft: string, fallback: string): string {
  const first = draft.split("\n").map((l) => l.replace(/^[#>\-*\s]+/, "").replace(/[*_`[\]]/g, "").trim()).find(Boolean) ?? "";
  return (first || fallback).slice(0, 80);
}

const WRITE_REQUEST = /\b(rewrite|rewording|draft|write|compose|summari[sz]e|outline|e-?mail|translate|shorten|schrijf|herschrijf|samenvat|vertaal|concept)/i;

/** Small models often forget the ```draft fence. When the question asked for text and the reply is just text, offer the whole reply as the draft. */
export function withFallbackDraft(r: Reply, question: string): Reply {
  if (r.drafts.length > 0 || r.tasks.length > 0 || !WRITE_REQUEST.test(question) || r.prose.length < 40) return r;
  return { ...r, drafts: [r.prose], prose: "" };
}
