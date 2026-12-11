import { describe, expect, it } from "vitest";
import { addLink, hasLink, removeLink } from "./tasklinks.js";

describe("addLink", () => {
  it("adds on a new line, or alone when the text is empty", () => {
    expect(addLink("", "Plan")).toBe("[[Plan]]");
    expect(addLink("some text\n", "Plan")).toBe("some text\n[[Plan]]");
  });
  it("does not add twice, ignoring case, alias and heading", () => {
    expect(addLink("see [[plan|the plan]]", "Plan")).toBe("see [[plan|the plan]]");
    expect(addLink("[[Plan#Goals]]", "Plan")).toBe("[[Plan#Goals]]");
  });
  it("links again when the only mention is in code", () => {
    expect(hasLink("`[[Plan]]`", "Plan")).toBe(false);
    expect(addLink("`[[Plan]]`", "Plan")).toBe("`[[Plan]]`\n[[Plan]]");
  });
});

describe("removeLink", () => {
  it("removes a link that sits alone on its line, line and all", () => {
    expect(removeLink("a\n[[Plan]]\nb", "Plan")).toBe("a\nb");
    expect(removeLink("[[Plan]]", "plan")).toBe("");
  });
  it("keeps the surrounding words", () => {
    expect(removeLink("see [[Plan|it]] now", "Plan")).toBe("see now");
  });
  it("removes every link to it but leaves other notes, embeds and code alone", () => {
    const t = "[[Plan]] and [[Other]]\n![[Plan]]\n`[[Plan]]`\n```\n[[Plan]]\n```\n[[Plan#H]]";
    expect(removeLink(t, "Plan")).toBe("and [[Other]]\n![[Plan]]\n`[[Plan]]`\n```\n[[Plan]]\n```");
  });
});
