import { describe, expect, it } from "vitest";
import { deleteColumn, deleteRow, duplicateRow, insertColumn, insertRow, moveColumn, moveRow, newTable, parseTable, serializeTable, setAlign, setWidths, splitRow, trimTableSource } from "./tables";

const SRC = "| Name | Qty |\n| :--- | ---: |\n| Tea | 2 |\n| Milk | 1 |";

describe("tables", () => {
  it("splits rows with optional outer pipes and escaped pipes", () => {
    expect(splitRow("| a | b |")).toEqual(["a", "b"]);
    expect(splitRow("a | b")).toEqual(["a", "b"]);
    expect(splitRow("| a \\| b | c |")).toEqual(["a | b", "c"]);
    expect(splitRow("|  |  |")).toEqual(["", ""]);
  });

  it("parses and writes back the same table, keeping alignment", () => {
    const m = parseTable(SRC)!;
    expect(m.rows).toEqual([["Name", "Qty"], ["Tea", "2"], ["Milk", "1"]]);
    expect(m.align).toEqual(["left", "right"]);
    expect(serializeTable(m)).toBe("| Name | Qty |\n| :--- | ---: |\n| Tea | 2 |\n| Milk | 1 |");
  });

  it("pads short rows and refuses text that is not a table", () => {
    expect(parseTable("| a | b |\n| --- | --- |\n| 1 |")!.rows[1]).toEqual(["1", ""]);
    expect(parseTable("just text")).toBeNull();
    expect(parseTable("| a | b |\n| x | y |")).toBeNull();
    expect(parseTable("| a | b |\n| --- |")).toBeNull();
  });

  it("keeps column widths as the number of dashes", () => {
    const m = parseTable("| a | b |\n| ---------- | --- |\n| 1 | 2 |")!;
    expect(m.widths).toEqual([10, 3]);
    expect(serializeTable(m).split("\n")[1]).toBe("| ---------- | --- |");
    expect(serializeTable(setWidths(m, [6, 12])).split("\n")[1]).toBe("| ------ | ------------ |");
    expect(serializeTable(setWidths(parseTable(SRC)!, [8, 4])).split("\n")[1]).toBe("| :-------- | ----: |");
    expect(insertColumn(m, 1).widths).toEqual([10, 7, 3]);
    expect(deleteColumn(m, 0).widths).toEqual([3]);
    expect(moveColumn(m, 0, 1).widths).toEqual([3, 10]);
  });

  it("round trips a pipe inside a cell", () => {
    const m = parseTable("| a |\n| --- |\n| x \\| y |")!;
    expect(m.rows[1]).toEqual(["x | y"]);
    expect(serializeTable(m)).toContain("x \\| y");
  });

  it("a new table has empty cells and parses again", () => {
    const t = serializeTable(newTable(3, 3));
    expect(t).toBe("|  |  |  |\n| --- | --- | --- |\n|  |  |  |\n|  |  |  |");
    expect(parseTable(t)!.rows).toHaveLength(3);
  });

  it("adds, copies, moves and deletes rows; the header stays", () => {
    const m = parseTable(SRC)!;
    expect(insertRow(m, 1).rows[1]).toEqual(["", ""]);
    expect(insertRow(m, 99).rows).toHaveLength(4);
    expect(insertRow(m, 0).rows[0]).toEqual(["Name", "Qty"]);
    expect(duplicateRow(m, 1).rows.map((r) => r[0])).toEqual(["Name", "Tea", "Tea", "Milk"]);
    expect(moveRow(m, 1, 2).rows.map((r) => r[0])).toEqual(["Name", "Milk", "Tea"]);
    expect(deleteRow(m, 1).rows.map((r) => r[0])).toEqual(["Name", "Milk"]);
    expect(deleteRow(m, 0).rows).toHaveLength(3);
  });

  it("adds, moves and deletes columns with their alignment; the last column stays", () => {
    const m = parseTable(SRC)!;
    const a = insertColumn(m, 1);
    expect(a.rows[0]).toEqual(["Name", "", "Qty"]);
    expect(a.align).toEqual(["left", null, "right"]);
    expect(moveColumn(m, 0, 1).rows[0]).toEqual(["Qty", "Name"]);
    expect(moveColumn(m, 0, 1).align).toEqual(["right", "left"]);
    expect(deleteColumn(m, 0).rows[1]).toEqual(["2"]);
    expect(deleteColumn(deleteColumn(m, 0), 0).rows[0]).toEqual(["Qty"]);
    expect(setAlign(m, 0, "center").align[0]).toBe("center");
  });
});

describe("trimTableSource", () => {
  it("leaves lines without a pipe after the table out of it", () => {
    expect(trimTableSource("| a |\n| --- |\n| 1 |\nsomething")).toBe("| a |\n| --- |\n| 1 |");
    expect(trimTableSource("| a |\n| --- |\n| 1 |\nx\ny")).toBe("| a |\n| --- |\n| 1 |");
    expect(trimTableSource("| a |\n| --- |\n| 1 |")).toBe("| a |\n| --- |\n| 1 |");
    expect(trimTableSource("| a |\n| --- |\n| 1 |\n| 2 |\nnote")).toBe("| a |\n| --- |\n| 1 |\n| 2 |");
  });
});
