import { describe, expect, it } from "vitest";
import { handOff, summarizeSteps, takeHandOff } from "./transfer";

describe("transfer", () => {
  it("hands a conversation over once", () => {
    expect(takeHandOff()).toBeNull();
    handOff([{ role: "user", text: "hi" }, { role: "assistant", text: "hello" }]);
    expect(takeHandOff()).toMatchObject([{ role: "user", text: "hi" }, { role: "assistant", text: "hello" }]);
    expect(takeHandOff()).toBeNull();
  });
  it("folds repeated steps together", () => {
    expect(summarizeSteps(["Searched your notes", "Searched your notes", "Read a note", "Searched your notes"])).toEqual(["Searched your notes ×2", "Read a note", "Searched your notes"]);
    expect(summarizeSteps([])).toEqual([]);
  });
});
