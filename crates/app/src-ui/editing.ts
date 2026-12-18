// Pure text-editing helpers for the Markdown editor. Each takes the textarea value and selection and
// returns { value, start, end } for the new state, or null when it does not apply.

/** New editor state after an edit: the full value plus the selection range. */
export interface TextEdit { value: string; start: number; end: number }

const ITEM = /^(\s*)([-*]|\d+\.)\s+(\[[ xX]\]\s+)?/;

// Enter inside a list item starts the next item; Enter on an empty item ends the list.
export function continueList(value: string, pos: number): TextEdit | null {
  const lineStart = value.lastIndexOf("\n", pos - 1) + 1;
  let lineEnd = value.indexOf("\n", pos);
  if (lineEnd === -1) lineEnd = value.length;
  const line = value.slice(lineStart, lineEnd);
  const m = ITEM.exec(line);
  if (!m || pos < lineStart + m[0].length) return null;
  if (line.slice(m[0].length).trim() === "") {
    const v = value.slice(0, lineStart) + value.slice(lineEnd);
    return { value: v, start: lineStart, end: lineStart };
  }
  const [, indent = "", marker = "", task] = m;
  const next = /^\d/.test(marker) ? parseInt(marker, 10) + 1 + "." : marker;
  const ins = "\n" + indent + next + " " + (task ? "[ ] " : "");
  const v = value.slice(0, pos) + ins + value.slice(pos);
  return { value: v, start: pos + ins.length, end: pos + ins.length };
}

// Wrap the selection in `mark` (e.g. ** for bold); wrapping already-wrapped text removes the marks.
export function toggleWrap(value: string, start: number, end: number, mark: string): TextEdit {
  const n = mark.length;
  const sel = value.slice(start, end);
  if (sel.length >= 2 * n && sel.startsWith(mark) && sel.endsWith(mark)) {
    const inner = sel.slice(n, sel.length - n);
    return { value: value.slice(0, start) + inner + value.slice(end), start, end: start + inner.length };
  }
  if (value.slice(start - n, start) === mark && value.slice(end, end + n) === mark) {
    return { value: value.slice(0, start - n) + sel + value.slice(end + n), start: start - n, end: end - n };
  }
  return { value: value.slice(0, start) + mark + sel + mark + value.slice(end), start: start + n, end: end + n };
}

// Tab / Shift+Tab: indent or outdent every line touched by the selection by two spaces.
export function indentLines(value: string, start: number, end: number, outdent: boolean): TextEdit {
  const first = value.lastIndexOf("\n", start - 1) + 1;
  const block = value.slice(first, end);
  const lines = block.split("\n");
  let firstDelta = 0, total = 0;
  const out = lines.map((l: string, i: number): string => {
    let delta = 0, r = l;
    if (outdent) {
      const strip = /^( {1,2}|\t)/.exec(l);
      if (strip) { r = l.slice(strip[0].length); delta = -strip[0].length; }
    } else { r = "  " + l; delta = 2; }
    if (i === 0) firstDelta = delta;
    total += delta;
    return r;
  });
  return {
    value: value.slice(0, first) + out.join("\n") + value.slice(end),
    start: Math.max(first, start + firstDelta),
    end: end + total,
  };
}

export function wordCount(text: string): number {
  const m = text.match(/\S+/g);
  return m ? m.length : 0;
}

const MARK = /^(\s*)(#{1,6}\s+|[-*]\s+\[[ xX]\]\s+|[-*]\s+|\d+\.\s+)?/;

/** Turns every line touched by the selection into a heading / bullet / checkbox line (`prefix`), or back into plain text when they all already are. */
export function toggleLinePrefix(value: string, start: number, end: number, prefix: string, force = false): TextEdit {
  const from = value.lastIndexOf("\n", start - 1) + 1;
  const nl = value.indexOf("\n", end);
  const to = nl === -1 ? value.length : nl;
  const lines = value.slice(from, to).split("\n");
  const all = !force && lines.every((l) => !l.trim() || (MARK.exec(l)?.[2] ?? "") === prefix);
  const out = lines.map((l) => {
    const m = MARK.exec(l) as RegExpExecArray;
    if (!l.trim() && lines.length > 1) return l;
    return m[1] + (all ? "" : prefix) + l.slice(m[0].length);
  });
  const text = out.join("\n");
  return { value: value.slice(0, from) + text + value.slice(to), start: from, end: from + text.length };
}

/** Moves lines `first`..`last` (0-based, inclusive) so they come before line `before` (0..number of lines). The result selects the moved lines; null when nothing would change. */
export function moveLines(value: string, first: number, last: number, before: number): TextEdit | null {
  if (before >= first && before <= last + 1) return null;
  const lines = value.split("\n");
  if (first < 0 || last >= lines.length || before > lines.length) return null;
  const block = lines.slice(first, last + 1);
  const rest = [...lines.slice(0, first), ...lines.slice(last + 1)];
  const at = before > last ? before - block.length : before;
  rest.splice(at, 0, ...block);
  const start = rest.slice(0, at).reduce((n, l) => n + l.length + 1, 0);
  return { value: rest.join("\n"), start, end: start + block.join("\n").length };
}
