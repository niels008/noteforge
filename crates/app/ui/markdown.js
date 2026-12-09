// A small Markdown renderer. Everything is HTML-escaped first, then a limited set of tags is added,
// so note text (which can arrive from another device) can never inject markup or scripts.
(function () {
  function esc(s) {
    return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  function inline(raw) {
    let s = esc(raw);
    const codes = [];
    s = s.replace(/`([^`]+)`/g, (_, c) => { codes.push(c); return "\u0000" + (codes.length - 1) + "\u0000"; });
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<em>$2</em>");
    // Only http(s) links; quotes were escaped above so the URL cannot break out of the attribute.
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
      (_, text, url) => `<a href="${url}" title="${url}">${text}</a>`);
    return s.replace(/\u0000(\d+)\u0000/g, (_, i) => "<code>" + codes[Number(i)] + "</code>");
  }

  // Returns HTML. Task items carry data-line (index of the source line) so the UI can toggle them.
  function render(md) {
    const lines = md.replace(/\r\n?/g, "\n").split("\n");
    const out = [];
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      let m;
      if (/^```/.test(line)) {
        const code = [];
        i++;
        while (i < lines.length && !/^```/.test(lines[i])) code.push(lines[i++]);
        i++;
        out.push("<pre><code>" + esc(code.join("\n")) + "</code></pre>");
      } else if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) {
        out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`);
        i++;
      } else if (/^(-{3,}|\*{3,})\s*$/.test(line)) {
        out.push("<hr>");
        i++;
      } else if (/^>\s?/.test(line)) {
        const q = [];
        while (i < lines.length && /^>\s?/.test(lines[i])) q.push(lines[i++].replace(/^>\s?/, ""));
        out.push("<blockquote>" + inline(q.join(" ")) + "</blockquote>");
      } else if (/^\s*[-*]\s+/.test(line)) {
        const items = [];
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
        const items = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          items.push("<li>" + inline(lines[i].replace(/^\s*\d+\.\s+/, "")) + "</li>");
          i++;
        }
        out.push("<ol>" + items.join("") + "</ol>");
      } else if (line.trim() === "") {
        i++;
      } else {
        const p = [];
        while (i < lines.length && lines[i].trim() !== "" &&
               !/^(```|#{1,3}\s|>|\s*[-*]\s|\s*\d+\.\s|-{3,}\s*$|\*{3,}\s*$)/.test(lines[i])) p.push(lines[i++]);
        out.push("<p>" + inline(p.join(" ")) + "</p>");
      }
    }
    return out.join("\n");
  }

  // Flip "- [ ]" / "- [x]" on one source line; returns the new text.
  function toggleTask(md, lineIndex) {
    const lines = md.split("\n");
    const l = lines[lineIndex];
    if (l === undefined) return md;
    lines[lineIndex] = l.replace(/^(\s*[-*]\s+)\[( |x|X)\]/, (_, pre, c) => pre + (c === " " ? "[x]" : "[ ]"));
    return lines.join("\n");
  }

  window.Markdown = { render, toggleTask };
})();
