import { describe, expect, it } from "vitest";
import { draftTitle, parseReply, withFallbackDraft } from "./proposals";

describe("parseReply", () => {
  it("separates the sentence, the draft and the task lines", () => {
    const r = parseReply("Here is a follow-up.\n\n```draft\nHi Anna,\n\nThanks for the call.\n```\n\nTASK: Send the quote | 2026-12-24\n- TASK: Book the room\nDone.");
    expect(r.drafts).toEqual(["Hi Anna,\n\nThanks for the call."]);
    expect(r.tasks).toEqual([{ title: "Send the quote", due: "2026-12-24" }, { title: "Book the room", due: null }]);
    expect(r.prose).toBe("Here is a follow-up.\n\nDone.");
  });
  it("treats a draft that is still being written as a draft, not as prose", () => {
    const r = parseReply("Sure.\n```draft\n# Outline\n- one");
    expect(r.drafts).toEqual(["# Outline\n- one"]);
    expect(r.prose).toBe("Sure.");
  });
  it("leaves ordinary text and other code blocks alone, and ignores empty drafts and tasks", () => {
    const r = parseReply("Use this:\n```rust\nfn main() {}\n```\nTASK:\n```draft\n\n```");
    expect(r.drafts).toEqual([]);
    expect(r.tasks).toEqual([]);
    expect(r.prose).toContain("fn main() {}");
  });
  it("cuts long task titles and keeps a date only in the right shape", () => {
    const r = parseReply(`TASK: ${"x".repeat(400)} | tomorrow`);
    expect(r.tasks[0]!.title.length).toBeLessThanOrEqual(300);
  });
});

describe("draftTitle", () => {
  it("uses the first heading or line, without Markdown", () => {
    expect(draftTitle("# **Launch** plan\n\ntext", "x")).toBe("Launch plan");
    expect(draftTitle("\n\n", "Fallback")).toBe("Fallback");
    expect(draftTitle("- [[Link]] first", "x")).toBe("Link first");
  });
});

describe("withFallbackDraft", () => {
  const long = "Hi Anna, thanks for the call today. I will send the quote on Friday and book the room.";
  it("offers a plain reply to a writing request as the draft", () => {
    const r = withFallbackDraft(parseReply(long), "Draft a follow-up email");
    expect(r.drafts).toEqual([long]);
    expect(r.prose).toBe("");
  });
  it("leaves questions, short replies and replies that already have a draft or tasks alone", () => {
    expect(withFallbackDraft(parseReply(long), "What did we decide?").drafts).toEqual([]);
    expect(withFallbackDraft(parseReply("Sure."), "Draft an email").drafts).toEqual([]);
    expect(withFallbackDraft(parseReply("Ok\n```draft\nx\n```"), "Draft an email").drafts).toEqual(["x"]);
    expect(withFallbackDraft(parseReply(long + "\nTASK: Send"), "Draft an email").drafts).toEqual([]);
  });
});
