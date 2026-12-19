// Turns an assistant answer (light Markdown, as models write it) into blocks and inline pieces for display.
// Pure and small on purpose: nothing here produces HTML, the React side renders the pieces as text, so an answer can never inject markup.

export type Inline = { t: "text" | "b" | "i" | "code"; v: string } | { t: "cite"; n: number };
export type Block =
  | { t: "p"; lines: Inline[][] }
  | { t: "h"; inline: Inline[] }
  | { t: "ul" | "ol"; items: Inline[][] }
  | { t: "code"; v: string };

const INLINE = /(\*\*[^*\n]+?\*\*|\*\*[^*\n]+$|`[^`\n]+`|\[\d+\]|\*[^*\s][^*\n]*?\*)/g;

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  for (const part of s.split(INLINE)) {
    if (!part) continue;
    let m: RegExpExecArray | null;
    if ((m = /^\*\*(.+?)(?:\*\*)?$/.exec(part)) && part.startsWith("**") && part.length > 2 && !part.slice(2).includes("*", 0)) out.push({ t: "b", v: m[1] ?? "" }); // a bold that is still being written has no closing ** yet
    else if ((m = /^\*\*(.+)\*\*$/.exec(part))) out.push({ t: "b", v: m[1] ?? "" });
    else if ((m = /^`(.+)`$/.exec(part))) out.push({ t: "code", v: m[1] ?? "" });
    else if ((m = /^\[(\d+)\]$/.exec(part))) out.push({ t: "cite", n: Number(m[1]) });
    else if ((m = /^\*(.+)\*$/.exec(part))) out.push({ t: "i", v: m[1] ?? "" });
    else out.push({ t: "text", v: part });
  }
  return out;
}

const BULLET = /^\s*(?:[-*•])\s+(.*)$/;
const NUMBERED = /^\s*\d+[.)]\s+(.*)$/;
const HEADING = /^\s{0,3}#{1,4}\s+(.*)$/;

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.replace(/\r/g, "").split("\n");
  let para: string[] = [];
  const flush = () => { if (para.length) { blocks.push({ t: "p", lines: para.map(parseInline) }); para = []; } };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (/^\s*```/.test(line)) { // a fenced block runs to the closing fence, or to the end while the answer is still arriving
      flush();
      const body: string[] = [];
      for (i++; i < lines.length && !/^\s*```/.test(lines[i] ?? ""); i++) body.push(lines[i] ?? "");
      blocks.push({ t: "code", v: body.join("\n") });
      continue;
    }
    const h = HEADING.exec(line), b = BULLET.exec(line), n = NUMBERED.exec(line);
    if (h) { flush(); blocks.push({ t: "h", inline: parseInline(h[1] ?? "") }); }
    else if (b || n) {
      flush();
      const kind = b ? "ul" : "ol";
      const last = blocks[blocks.length - 1];
      const item = parseInline(((b ?? n)?.[1]) ?? "");
      if (last && last.t === kind) last.items.push(item); else blocks.push({ t: kind, items: [item] });
    } else if (!line.trim()) flush();
    else para.push(line.trim());
  }
  flush();
  return blocks;
}
