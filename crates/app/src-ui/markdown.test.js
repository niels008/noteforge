import { describe, expect, it } from "vitest";
import { highlight, render, toggleTask } from "./markdown.js";

describe("render", () => {
  it("renders headings, emphasis, code and lists", () => {
    const html = render("# Title\n\nsome **bold** and *em* and `code`\n\n- a\n- b");
    expect(html).toContain("<h1>Title</h1>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>em</em>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("<li>a</li>");
  });

  it("never lets raw HTML through", () => {
    const html = render('<script>alert(1)</script> <img src=x onerror=alert(1)>');
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/<img/i);
    expect(html).toContain("&lt;script&gt;");
  });

  it("only links http(s) URLs", () => {
    expect(render("[x](javascript:alert(1))")).not.toContain("<a");
    expect(render("[x](data:text/html;base64,AAAA)")).not.toContain("<a");
    expect(render("[ok](https://example.com/a?b=1)")).toContain('<a href="https://example.com/a?b=1"');
  });

  it("cannot break out of the href attribute", () => {
    const html = render('[x](https://e.com/" onmouseover="alert(1))');
    expect(html).not.toMatch(/onmouseover=(?!&quot;)/);
    expect(html).not.toContain('" onmouseover');
  });

  it("escapes content inside code fences and inline code", () => {
    expect(render("```\n<b>hi</b>\n```")).toContain("&lt;b&gt;hi&lt;/b&gt;");
    expect(render("`<i>`")).toContain("<code>&lt;i&gt;</code>");
  });

  it("marks task items with their source line", () => {
    const html = render("intro\n\n- [ ] one\n- [x] two");
    expect(html).toContain('data-line="2"');
    expect(html).toContain('data-line="3"');
    expect(html).toMatch(/data-line="3" checked/);
  });
});

describe("toggleTask", () => {
  it("flips only the chosen line", () => {
    const src = "- [ ] one\n- [x] two";
    expect(toggleTask(src, 0)).toBe("- [x] one\n- [x] two");
    expect(toggleTask(src, 1)).toBe("- [ ] one\n- [ ] two");
  });

  it("ignores lines that are not tasks or out of range", () => {
    expect(toggleTask("plain", 0)).toBe("plain");
    expect(toggleTask("- [ ] a", 5)).toBe("- [ ] a");
  });
});

describe("extras", () => {
  it("renders tables with alignment and escapes cell text", () => {
    const html = render("| a | b |\n|:--|--:|\n| 1 | <i>2</i> |");
    expect(html).toContain("<table>");
    expect(html).toContain('<th style="text-align:right">b</th>');
    expect(html).toContain("&lt;i&gt;2&lt;/i&gt;");
    expect(html).not.toMatch(/<i>/);
  });
  it("renders strikethrough and deep headings", () => {
    expect(render("~~gone~~")).toContain("<del>gone</del>");
    expect(render("#### Four")).toContain("<h4>Four</h4>");
  });
  it("does not treat a lone pipe line as a table", () => {
    expect(render("a | b")).toContain("<p>a | b</p>");
  });
});

describe("code highlighting", () => {
  it("wraps keywords, strings, numbers and comments", () => {
    const html = highlight('const x = "hi"; // note\nlet n = 42', "js");
    expect(html).toContain('<span class="tok-k">const</span>');
    expect(html).toContain('<span class="tok-s">&quot;hi&quot;</span>');
    expect(html).toContain('<span class="tok-c">// note</span>');
    expect(html).toContain('<span class="tok-n">42</span>');
  });
  it("knows aliases and case-insensitive SQL", () => {
    expect(highlight("fn main() {}", "rs")).toContain('<span class="tok-k">fn</span>');
    expect(highlight("SELECT a FROM t", "tsql")).toContain('<span class="tok-k">SELECT</span>');
    expect(highlight("# c", "python")).toContain("tok-c");
  });
  it("does not highlight words inside strings or longer identifiers", () => {
    const html = highlight('"const" constant', "js");
    expect(html).not.toContain('<span class="tok-k">');
  });
  it("leaves unknown languages as plain escaped text", () => {
    expect(highlight("<b>x</b>", "brainf")).toBe("&lt;b&gt;x&lt;/b&gt;");
    expect(highlight("<b>", "")).toBe("&lt;b&gt;");
  });
  it("stays inert for hostile code in any language", () => {
    const evil = '<img src=x onerror=alert(1)> "<script>alert(1)</script>" // <svg onload=1>';
    for (const l of ["js", "rust", "python", "sql", "bash", "json", "css", ""]) {
      const html = highlight(evil, l);
      expect(html).not.toMatch(/<(img|script|svg)/i);
    }
  });
  it("renders fenced blocks with a language class only for known languages", () => {
    expect(render("```js\nlet a = 1\n```")).toContain('<code class="lang-js">');
    expect(render("```nope\nlet a = 1\n```")).toContain("<pre><code>let a = 1</code></pre>");
    expect(render('```js" onclick="x\n1\n```')).not.toContain("onclick");
  });
});

describe("wikilinks, embeds and hashtags", () => {
  it("renders [[links]] with alias and heading", () => {
    expect(render("see [[Alpha]]")).toContain('<a class="wikilink" href="#" data-target="Alpha" data-heading="">Alpha</a>');
    expect(render("[[Alpha|the first]]")).toContain(">the first</a>");
    expect(render("[[Alpha#Intro]]")).toContain('data-heading="Intro">Alpha › Intro</a>');
    expect(render("[[#Local]]")).toContain('data-target="" data-heading="Local">Local</a>');
  });
  it("renders embeds as placeholders for the UI to fill", () => {
    expect(render("![[photo.png]]")).toContain('<span class="embed" data-target="photo.png">photo.png</span>');
    expect(render("![[Other note|x]]")).toContain('data-target="Other note"');
  });
  it("renders #tags but not headings, urls or entities", () => {
    expect(render("a #idea b")).toContain('<a class="hashtag" href="#" data-tag="idea">#idea</a>');
    expect(render("(#work/clients)")).toContain('data-tag="work/clients"');
    expect(render("# Heading")).not.toContain("hashtag");
    expect(render("http://x.y/#anchor")).not.toContain("hashtag");
    expect(render("it's #1")).not.toContain("hashtag");
  });
  it("leaves code alone", () => {
    expect(render("`[[Nope]] #nope`")).toBe("<p><code>[[Nope]] #nope</code></p>");
    expect(render("```\n[[Nope]] #nope\n```")).not.toContain("wikilink");
  });
  it("cannot be used to inject markup", () => {
    const html = render('[[x" onmouseover="alert(1)]] [[<img src=x onerror=alert(1)>]] ![[a"><script>]]');
    expect(html).not.toMatch(/<img|<script/);
    expect(html).not.toMatch(/data-target="[^"]*" onmouseover/);
  });
  it("keeps emphasis working around links", () => {
    expect(render("**bold [[A]]** and *it*")).toContain("<strong>bold ");
  });
});
