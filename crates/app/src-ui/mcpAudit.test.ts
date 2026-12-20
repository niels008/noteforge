import { describe, expect, it } from "vitest";
import { auditText } from "./mcpAudit";

describe("auditText", () => {
  it("says what the assistant did and whether it was refused", () => {
    expect(auditText({ ts_ms: 1, tool: "read_note", write: false, ok: true, detail: "id=a.md" })).toBe("read_note (read): id=a.md");
    expect(auditText({ ts_ms: 1, tool: "update_note", write: true, ok: false, detail: "blocked: read-only" })).toBe("update_note (changed, refused): blocked: read-only");
    expect(auditText({ ts_ms: 1, tool: "get_overview", write: false, ok: true, detail: "" })).toBe("get_overview (read)");
  });
});
