import { describe, expect, it } from "vitest";
import { findEmbeds, removeEmbed } from "./embeds";

describe("findEmbeds", () => {
  it("finds embeds with headings and aliases, in order", () => {
    const t = "a ![[one.png]] b ![[Note#Part|x]]\n![[two.jpg]]";
    expect(findEmbeds(t).map((e) => e.target)).toEqual(["one.png", "Note", "two.jpg"]);
  });
  it("ignores code and plain links", () => {
    const t = "`![[a.png]]` and [[b]]\n```\n![[c.png]]\n```\n![[d.png]]";
    expect(findEmbeds(t).map((e) => e.target)).toEqual(["d.png"]);
  });
});

describe("removeEmbed", () => {
  it("removes a picture that sits alone on its line, with the gap", () => {
    const t = "Intro\n\n![[a.png]]\n\nOutro";
    expect(removeEmbed(t, "a.png", 0)?.value).toBe("Intro\n\nOutro");
  });
  it("keeps the text around an inline picture", () => {
    expect(removeEmbed("see ![[a.png]] here", "a.png", 0)?.value).toBe("see  here");
  });
  it("removes only the chosen one of two identical pictures", () => {
    const t = "![[a.png]]\ntext\n![[a.png]]";
    expect(removeEmbed(t, "a.png", 1)?.value).toBe("![[a.png]]\ntext");
    expect(removeEmbed(t, "a.png", 0)?.value).toBe("text\n![[a.png]]");
  });
  it("does not count an embed of another file or one inside code", () => {
    const t = "`![[a.png]]`\n![[b.png]]\n![[a.png]]";
    expect(removeEmbed(t, "a.png", 0)?.value).toBe("`![[a.png]]`\n![[b.png]]");
  });
  it("handles the first and last line and a missing picture", () => {
    expect(removeEmbed("![[a.png]]\nrest", "a.png", 0)?.value).toBe("rest");
    expect(removeEmbed("rest\n![[a.png]]", "a.png", 0)?.value).toBe("rest");
    expect(removeEmbed("![[a.png]]", "a.png", 0)?.value).toBe("");
    expect(removeEmbed("nothing", "a.png", 0)).toBeNull();
    expect(removeEmbed("![[a.png]]", "a.png", 1)).toBeNull();
  });
});

import { jiraLinkInLine } from "./embeds";
describe("jiraLinkInLine", () => {
  it("finds a line that is only a Jira issue address", () => {
    expect(jiraLinkInLine("https://acme.atlassian.net/browse/PAY-12")).toEqual({ from: 0, to: 40, url: "https://acme.atlassian.net/browse/PAY-12" });
    expect(jiraLinkInLine("  https://acme.atlassian.net/browse/PAY-12?focusedId=3 ")?.url).toBe("https://acme.atlassian.net/browse/PAY-12?focusedId=3");
  });
  it("leaves text around the address, other hosts and other pages alone", () => {
    for (const l of ["see https://acme.atlassian.net/browse/PAY-12", "https://acme.atlassian.net/browse/PAY-12 done", "https://evil.example/browse/PAY-12", "http://acme.atlassian.net/browse/PAY-12", "https://acme.atlassian.net/wiki/spaces/X", "[x](https://acme.atlassian.net/browse/PAY-12)"]) expect(jiraLinkInLine(l)).toBeNull();
  });
});
