import { expect, it } from "vitest";
import { groupThemes } from "./themes";

it("groups ideas by a shared word and puts the rest under Other", () => {
  const g = groupThemes([{ title: "Export schedules to Excel" }, { title: "Bulk export of payslips" }, { title: "Single sign-on" }, { title: "Mobile approvals" }]);
  expect(g[0].theme).toBe("Export");
  expect(g[0].items).toHaveLength(2);
  expect(g[g.length - 1].theme).toBe("Other");
  expect(g[g.length - 1].items).toHaveLength(2);
});
