import { describe, expect, it } from "vitest";

describe("restore summary", () => {
  it("names what happened, and says when nothing did", async () => {

    const m = await import("./backupText");
    expect(m.restoreSummary({ notes_added: 2, notes_as_copy: 1, notes_unchanged: 9, planner_merged: true, data_added: 0, data_kept: 3, settings_restored: 0 })).toBe('2 notes added, 1 note saved as "(from backup)" next to the one you have, tasks and events merged, 3 data files kept as they are.');
    expect(m.restoreSummary({ notes_added: 0, notes_as_copy: 0, notes_unchanged: 4, planner_merged: false, data_added: 0, data_kept: 0, settings_restored: 0 })).toBe("Nothing to restore: everything was already here.");
  });
  it("formats sizes", async () => {
    const m = await import("./backupText");
    expect(m.size(2048)).toBe("2 KB");
    expect(m.size(3 * (1 << 20))).toBe("3.0 MB");
  });
});
