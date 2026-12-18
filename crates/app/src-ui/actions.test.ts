import { expect, it } from "vitest";
import { actionItems } from "./actions";

it("reads unchecked items of the Action items section only", () => {
  const body = "## Summary\n- [ ] not here\n\n## Action items\n- [ ] Fix two bugs (Anna, 12 March)\n- [x] done already\n* [ ] Send notes\n\n## Transcript\n- [ ] nor here\n";
  expect(actionItems(body)).toEqual(["Fix two bugs (Anna, 12 March)", "Send notes"]);
  expect(actionItems("no sections")).toEqual([]);
});
