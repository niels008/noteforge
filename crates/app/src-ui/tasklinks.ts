// Adding and removing `[[note]]` links in a task's notes text. Pure, so it can be tested without the app.
// (Embeds, `![[...]]`, and anything inside code are left alone, as the preview does.)

const LINK = /(?<!!)\[\[([^\]|#]*?)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/g;

// Appends `[[title]]` on its own line, unless the text already links to that note.
export function addLink(text: string, title: string): string {
  const t = title.trim();
  if (!t) return text;
  if (hasLink(text, t)) return text;
  return (text.trim() ? text.replace(/\s+$/, "") + "\n" : "") + `[[${t}]]`;
}

export function hasLink(text: string, title: string): boolean {
  return linesOutsideCode(text).some(({ line }) => [...line.matchAll(LINK)].some((m) => (m[1] ?? "").trim().toLowerCase() === title.trim().toLowerCase()));
}

// Removes every link to `target`. A line that held only such links disappears completely.
export function removeLink(text: string, target: string): string {
  const want = target.trim().toLowerCase();
  const out: string[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const f = line.match(/^\s*(```+|~~~+)/);
    if (f && !fence) { fence = f[1]?.[0] ?? null; out.push(line); continue; }
    if (f && fence === f[1]?.[0]) { fence = null; out.push(line); continue; }
    if (fence || !line.includes("[[")) { out.push(line); continue; }
    const masked = line.replace(/`[^`]*`/g, (c: string) => " ".repeat(c.length));
    let result = "", last = 0, hit = false;
    for (const m of masked.matchAll(LINK)) {
      if ((m[1] ?? "").trim().toLowerCase() !== want) continue;
      hit = true;
      result += line.slice(last, m.index);
      last = (m.index ?? 0) + m[0].length;
    }
    if (!hit) { out.push(line); continue; }
    result += line.slice(last);
    if (result.trim() !== "") out.push((line.match(/^[ \t]*/)?.[0] ?? "") + result.trim().replace(/[ \t]{2,}/g, " "));
  }
  return out.join("\n");
}

function linesOutsideCode(text: string): { line: string }[] {
  const res: { line: string }[] = [];
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const f = line.match(/^\s*(```+|~~~+)/);
    if (f && !fence) fence = f[1]?.[0] ?? null;
    else if (f && fence === f[1]?.[0]) fence = null;
    else if (!fence) res.push({ line: line.replace(/`[^`]*`/g, (c: string) => " ".repeat(c.length)) });
  }
  return res;
}
