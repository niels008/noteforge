import { describe, expect, it } from "vitest";
import { render, toggleTask } from "./markdown.js";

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
