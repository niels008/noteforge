// Finding and removing `![[...]]` embeds in note text. Pure, so it can be tested without the app.

/** An embed's offsets into the note text and the note it points at. */
export interface EmbedHit { start: number; end: number; target: string }

const EMBED = /!\[\[([^\]|#]+?)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g;

// Every embed outside code, in reading order: { start, end, target } with offsets into `text`.
// Code (fenced blocks and `inline code`) is skipped, exactly as the preview does.
export function findEmbeds(text: string): EmbedHit[] {
  const out: EmbedHit[] = [];
  let fence: string | null = null, offset = 0;
  for (const line of text.split("\n")) {
    const f = line.match(/^\s*(```+|~~~+)/);
    if (f && !fence) fence = f[1]?.[0] ?? null;
    else if (f && fence === f[1]?.[0]) fence = null;
    else if (!fence && line.includes("![[")) {
      const masked = line.replace(/`[^`]*`/g, (c: string) => " ".repeat(c.length));
      for (const m of masked.matchAll(EMBED)) out.push({ start: offset + (m.index ?? 0), end: offset + (m.index ?? 0) + m[0].length, target: (m[1] ?? "").trim() });
    }
    offset += line.length + 1;
  }
  return out;
}

// Removes the `nth` (0-based, counting only embeds of this `target`) embed. If it was alone on its line,
// the line goes too, together with one blank line so no gap is left behind. Returns the new text and
// where the cursor should go, or null when no such embed exists.
export function removeEmbed(text: string, target: string, nth: number): { value: string; caret: number } | null {
  const hit = findEmbeds(text).filter((e) => e.target === target)[nth];
  if (!hit) return null;
  let { start, end } = hit;
  const lineStart = text.lastIndexOf("\n", start - 1) + 1;
  let lineEnd = text.indexOf("\n", end);
  if (lineEnd === -1) lineEnd = text.length;
  if (text.slice(lineStart, start).trim() === "" && text.slice(end, lineEnd).trim() === "") {
    start = lineStart;
    end = Math.min(lineEnd + 1, text.length); // the line break too
    const before = text.slice(0, start), after = text.slice(end);
    if (/(^|\n)\n$/.test(before) && (after.startsWith("\n") || after === "")) end = Math.min(end + (after.startsWith("\n") ? 1 : 0), text.length);
    else if (start > 0 && end >= text.length && before.endsWith("\n")) start -= 1; // last line: drop the break before it
  }
  return { value: text.slice(0, start) + text.slice(end), caret: start };
}

const JIRA_LINE = /^(\s*)(https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)*\.atlassian\.net\/browse\/[A-Za-z][A-Za-z0-9_]*-\d+(?:[?#]\S*)?)\s*$/i;

/** A line that holds nothing but a Jira issue address is shown as an issue card (like a Notion embed). Returns where the address sits in the line. */
export function jiraLinkInLine(line: string): { from: number; to: number; url: string } | null {
  const m = JIRA_LINE.exec(line);
  if (!m) return null;
  const from = (m[1] ?? "").length;
  return { from, to: from + (m[2] ?? "").length, url: m[2] ?? "" };
}
