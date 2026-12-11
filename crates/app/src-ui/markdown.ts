// A small Markdown renderer. Everything is HTML-escaped first, then a limited set of tags is added,
// so note text (which can arrive from another device) can never inject markup or scripts.
function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

// ---- syntax highlighting: a small tokenizer, no dependencies --------------------------------------
type LangId = "js" | "rust" | "python" | "sql" | "bash" | "json" | "go" | "java" | "css";
const KEYWORDS: Readonly<Record<LangId, string>> = {
  js: "const let var function return if else for while do class extends new import from export default async await try catch finally throw switch case break continue typeof instanceof this super null undefined true false of in void yield static get set",
  rust: "fn let mut pub struct enum impl trait use mod match if else for while loop return self Self const static ref move async await true false as where crate super unsafe type dyn in break continue",
  python: "def class return if elif else for while import from as with try except finally raise lambda None True False and or not in is pass yield async await global nonlocal del assert break continue",
  sql: "select from where insert into update delete create table alter drop join left right inner outer on group by order having limit offset values set and or not null as distinct union all primary key foreign references index case when then else end is in like between exists top asc desc",
  bash: "if then else elif fi for do done while until case esac function in return export local echo cd exit set unset",
  json: "true false null",
  go: "func package import var const type struct interface map chan go defer return if else for range switch case default break continue select nil true false",
  java: "class interface extends implements public private protected static final void new return if else for while do switch case break continue try catch finally throw throws import package this super null true false int long boolean double float char byte short",
  css: "important",
};
const ALIASES: Readonly<Record<string, LangId>> = {
  javascript: "js", jsx: "js", ts: "js", typescript: "js", tsx: "js", mjs: "js", node: "js",
  rs: "rust", py: "python", python3: "python", sh: "bash", shell: "bash", zsh: "bash",
  tsql: "sql", plsql: "sql", sqlite: "sql", golang: "go", kotlin: "java", csharp: "java", cs: "java", c: "java", cpp: "java",
};
const COMMENT: Readonly<Record<LangId, string>> = { js: "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/", rust: "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/",
  python: "#[^\\n]*", bash: "#[^\\n]*", sql: "--[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/", go: "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/",
  java: "\\/\\/[^\\n]*|\\/\\*[\\s\\S]*?\\*\\/", css: "\\/\\*[\\s\\S]*?\\*\\/", json: "(?!)" };

function langOf(name: string | undefined): LangId | null {
  const k = (name || "").toLowerCase();
  const l = ALIASES[k] || k;
  return isLang(l) ? l : null;
}
function isLang(l: string): l is LangId {
  return Object.prototype.hasOwnProperty.call(KEYWORDS, l);
}

interface Tokenizer { re: RegExp; words: Set<string>; fold: boolean }
const cache = new Map<LangId, Tokenizer>();
function tokenizer(lang: LangId): Tokenizer {
  const hit = cache.get(lang);
  if (hit) return hit;
  const re = new RegExp(
    `(${COMMENT[lang]})|("(?:\\\\.|[^"\\\\\\n])*"|'(?:\\\\.|[^'\\\\\\n])*'|` + "`(?:\\\\.|[^`\\\\])*`)" +
    `|(\\b\\d[\\d_]*(?:\\.\\d+)?(?:e[+-]?\\d+)?\\b|\\b0x[0-9a-f]+\\b)|([A-Za-z_][A-Za-z0-9_]*)`, "gi");
  const made: Tokenizer = { re, words: new Set(KEYWORDS[lang].split(" ")), fold: lang === "sql" };
  cache.set(lang, made);
  return made;
}

// Returns escaped HTML with <span class="tok-…"> wrappers. Only text between tokens and token text,
// both escaped, ever reach the output, so code from any source stays inert.
function highlight(code: string, langName?: string): string {
  const lang = langOf(langName);
  if (!lang) return esc(code);
  const { re, words, fold } = tokenizer(lang);
  re.lastIndex = 0;
  let out = "", last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(code)) !== null) {
    out += esc(code.slice(last, m.index));
    const [text, comment, str, num, word] = m;
    const cls = comment ? "c" : str ? "s" : num ? "n" : words.has(fold ? word.toLowerCase() : word) ? "k" : null;
    out += cls ? `<span class="tok-${cls}">${esc(text)}</span>` : esc(text);
    last = m.index + text.length;
    if (text.length === 0) re.lastIndex++;
  }
  return out + esc(code.slice(last));
}

function cells(row: string): string[] {
  return row.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c: string) => c.trim());
}
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function inline(raw: string): string {
  let s = esc(raw);
  const codes: string[] = [];
  s = s.replace(/`([^`]+)`/g, (_: string, c: string) => { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
  // Obsidian-style syntax. The generated HTML is parked so the emphasis rules below cannot touch it.
  // `s` is already escaped, so every captured piece is safe inside text and attributes.
  const parked: string[] = [];
  const park = (html: string): string => { parked.push(html); return "\u0001" + (parked.length - 1) + "\u0001"; };
  s = s.replace(/!\[\[([^\]|#]+?)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g,
    (_: string, target: string) => park(`<span class="embed" data-target="${target.trim()}">${target.trim()}</span>`));
  s = s.replace(/\[\[([^\]|#]*)(?:#([^\]|]*))?(?:\|([^\]]*))?\]\]/g, (all: string, target: string, heading: string | undefined, alias: string | undefined) => {
    if (!target.trim() && !heading) return all;
    const label = alias?.trim() || (target.trim() + (heading ? (target.trim() ? " › " : "") + heading.trim() : ""));
    return park(`<a class="wikilink" href="#" data-target="${target.trim()}" data-heading="${(heading || "").trim()}">${label}</a>`);
  });
  s = s.replace(/(^|[\s(,])#([A-Za-z_\u00C0-\uFFFF][\w\-/\u00C0-\uFFFF]*)/g,
    (_: string, pre: string, tag: string) => pre + park(`<a class="hashtag" href="#" data-tag="${tag.replace(/[-/]+$/, "")}">#${tag}</a>`));
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
  // Only http(s) links; quotes were escaped above so the URL cannot break out of the attribute.
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    (_: string, text: string, url: string) => `<a href="${url}" title="${url}">${text}</a>`);
  s = s.replace(/\u0001(\d+)\u0001/g, (_: string, i: string) => parked[Number(i)]);
  return s.replace(/\u0000(\d+)\u0000/g, (_: string, i: string) => "<code>" + codes[Number(i)] + "</code>");
}

// Returns HTML. Task items carry data-line (index of the source line) so the UI can toggle them.
function render(md: string): string {
  const lines = md.replace(/\r\n?/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    let m: RegExpExecArray | null;
    if (/^```/.test(line)) {
      const lang = (/^```\s*([A-Za-z0-9_+#-]+)/.exec(line) || [])[1] || "";
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
      i++;
      const known = langOf(lang);
      out.push(`<pre><code${known ? ` class="lang-${known}"` : ""}>` + highlight(code.join("\n"), lang) + "</code></pre>");
    } else if ((m = /^(#{1,6})\s+(.*)$/.exec(line))) {
      out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
      i++;
    } else if (line.includes("|") && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1]) && lines[i + 1].includes("-")) {
      const head = cells(line);
      const align = cells(lines[i + 1]).map((c) => (/^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : ""));
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) rows.push(cells(lines[i++]));
      const td = (tag: string, c: string, n: number): string => `<${tag}${align[n] ? ` style="text-align:${align[n]}"` : ""}>${inline(c)}</${tag}>`;
      out.push("<table><thead><tr>" + head.map((c, n) => td("th", c, n)).join("") + "</tr></thead><tbody>" +
        rows.map((r) => "<tr>" + head.map((_, n) => td("td", r[n] ?? "", n)).join("") + "</tr>").join("") + "</tbody></table>");
    } else if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
      out.push("<hr>");
      i++;
    } else if (/^>\s?/.test(line)) {
      const q: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ""));
      out.push("<blockquote>" + inline(q.join(" ")) + "</blockquote>");
    } else if (/^\s*[-*]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*]\s+/.test(lines[i])) {
        const text = lines[i].replace(/^\s*[-*]\s+/, "");
        const t = /^\[( |x|X)\]\s+(.*)$/.exec(text);
        if (t) {
          const done = t[1] !== " ";
          items.push(`<li class="task${done ? " done" : ""}"><input type="checkbox" data-line="${i}"${done ? " checked" : ""}>${inline(t[2])}</li>`);
        } else {
          items.push("<li>" + inline(text) + "</li>");
        }
        i++;
      }
      out.push("<ul>" + items.join("") + "</ul>");
    } else if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push("<li>" + inline(lines[i].replace(/^\s*\d+\.\s+/, "")) + "</li>");
        i++;
      }
      out.push("<ol>" + items.join("") + "</ol>");
    } else if (line.trim() === "") {
      i++;
    } else {
      const p: string[] = [];
      while (i < lines.length && lines[i].trim() !== "" &&
             !/^(```|#{1,6}\s|>|\s*[-*]\s|\s*\d+\.\s|-{3,}\s*$|\*{3,}\s*$)/.test(lines[i])) p.push(lines[i++]);
      out.push("<p>" + inline(p.join(" ")) + "</p>");
    }
  }
  return out.join("\n");
}

// Flip "- [ ]" / "- [x]" on one source line; returns the new text.
function toggleTask(md: string, lineIndex: number): string {
  const lines = md.split("\n");
  const l = lines[lineIndex];
  if (l === undefined) return md;
  lines[lineIndex] = l.replace(/^(\s*[-*]\s+)\[( |x|X)\]/, (_: string, pre: string, c: string) => pre + (c === " " ? "[x]" : "[ ]"));
  return lines.join("\n");
}

export { render, toggleTask, highlight };
