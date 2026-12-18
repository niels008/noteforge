// The "## Action items" of a meeting note (written by the summary): unchecked `- [ ]` lines, offered as tasks.

export function actionItems(body: string): string[] {
  const at = body.search(/^## Action items\s*$/m);
  if (at < 0) return [];
  const out: string[] = [];
  for (const raw of body.slice(at).split("\n").slice(1)) {
    if (/^## /.test(raw)) break; // the next section
    const m = /^\s*[-*]\s+\[ \]\s+(.+)$/.exec(raw);
    if (m) out.push(m[1].trim());
  }
  return out;
}
