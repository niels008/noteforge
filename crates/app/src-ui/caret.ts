// Which character of a <textarea> is under a point on screen? Textareas have no API for this, so a
// hidden copy of the text is laid out with the same font and width, and the position of each
// character is measured there. Used to drop an image exactly where the pointer is released.

const COPIED = ["fontFamily", "fontSize", "fontWeight", "fontStyle", "lineHeight", "letterSpacing", "wordSpacing", "tabSize",
  "textTransform", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft", "wordBreak"] as const;

export function caretIndexAt(ta: HTMLTextAreaElement, clientX: number, clientY: number): number {
  const text = ta.value;
  const n = text.length;
  if (n === 0) return 0;
  const cs = getComputedStyle(ta);
  const box = ta.getBoundingClientRect();
  const mirror = document.createElement("div");
  for (const p of COPIED) mirror.style[p] = cs[p];
  Object.assign(mirror.style, {
    position: "fixed", visibility: "hidden", pointerEvents: "none", boxSizing: "border-box", whiteSpace: "pre-wrap", overflowWrap: "break-word",
    left: `${box.left + ta.clientLeft}px`, top: `${box.top + ta.clientTop - ta.scrollTop}px`, width: `${ta.clientWidth}px`,
  });
  const node = document.createTextNode(text);
  mirror.append(node);
  document.body.append(mirror);
  try {
    const range = document.createRange();
    const rectOf = (i: number): DOMRect | null => {
      range.setStart(node, i);
      range.setEnd(node, Math.min(i + 1, n));
      const r = range.getClientRects()[0] ?? range.getBoundingClientRect();
      return r && (r.width || r.height) ? r : null;
    };
    // The last character that starts on or above the pointer's line (tops never decrease along the text).
    let lo = 0, hi = n - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      const r = rectOf(mid);
      if (r && r.top <= clientY) lo = mid; else hi = mid - 1;
    }
    const first = rectOf(lo);
    if (!first) return lo;
    const sameLine = (i: number): boolean => { const r = rectOf(i); return r !== null && Math.abs(r.top - first.top) < 3; };
    let start = lo, end = lo;
    while (start > 0 && sameLine(start - 1)) start--;
    while (end < n - 1 && sameLine(end + 1)) end++;
    let best = start, bestDist = Infinity;
    for (let i = start; i <= end; i++) {
      const r = rectOf(i);
      if (!r) continue;
      const d = Math.abs(r.left - clientX);
      if (d < bestDist) { best = i; bestDist = d; }
    }
    const last = rectOf(end);
    // Past the end of the line: after its last character, but before the line break itself.
    if (last && clientX > last.right && text[end] !== "\n") best = end + 1;
    return best;
  } finally {
    mirror.remove();
  }
}

// Sets a textarea's text the way typing would, so Cmd+Z / Cmd+Shift+Z still work. Assigning `.value`
// throws away the browser's undo history; `execCommand("insertText")` keeps it. Only the part that
// differs is replaced, so the cursor and scroll position stay where they are. `selStart`/`selEnd` say
// where the selection should be afterwards.
export function setTextKeepingUndo(ta: HTMLTextAreaElement, value: string, selStart: number = value.length, selEnd: number = selStart): void {
  const old = ta.value;
  if (value !== old) {
    const max = Math.min(old.length, value.length);
    let a = 0;
    while (a < max && old[a] === value[a]) a++;
    let b = 0;
    while (b < max - a && old[old.length - 1 - b] === value[value.length - 1 - b]) b++;
    const high = (c: number): boolean => c >= 0xd800 && c <= 0xdbff, low = (c: number): boolean => c >= 0xdc00 && c <= 0xdfff;
    if (a > 0 && high(old.charCodeAt(a - 1))) a--; // never split a character made of two UTF-16 units
    if (b > 0 && low(old.charCodeAt(old.length - b))) b--;
    const insert = value.slice(a, value.length - b);
    ta.focus({ preventScroll: true });
    ta.setSelectionRange(a, old.length - b);
    const ok = insert === "" ? document.execCommand("delete") : document.execCommand("insertText", false, insert);
    if (!ok || ta.value !== value) { // the browser refused: keep the edit, lose the undo step
      ta.value = value;
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    }
  }
  ta.setSelectionRange(selStart, selEnd);
}
