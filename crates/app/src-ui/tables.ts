// Markdown tables as data, so the table editor can change rows and columns and write the table back as plain Markdown.
// Pure (no DOM), so it can be tested. A table is its rows (the first is the header) and one alignment per column.

export type Align = "left" | "center" | "right" | null;
/** `widths` are relative column widths, kept in the Markdown as the number of dashes in the delimiter line (`| ------ | --- |`). */
export interface TableModel { rows: string[][]; align: Align[]; widths: number[] }

/** The cells of one table line. Leading / trailing pipes are optional; `\|` is a pipe inside a cell. */
export function splitRow(line: string): string[] {
  let t = line.trim();
  if (t.startsWith("|")) t = t.slice(1);
  if (t.endsWith("|") && !t.endsWith("\\|")) t = t.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < t.length; i++) {
    const ch = t[i] as string;
    if (ch === "\\" && t[i + 1] === "|") { cur += "|"; i++; }
    else if (ch === "|") { cells.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

const DELIM = /^:?-{1,}:?$/;

/** Reads a Markdown table; null when the text is not one (needs a header line and a delimiter line). */
export function parseTable(source: string): TableModel | null {
  const lines = source.split("\n").filter((l) => l.trim() !== "");
  if (lines.length < 2) return null;
  const header = splitRow(lines[0] as string);
  const delim = splitRow(lines[1] as string);
  if (!delim.every((d) => DELIM.test(d)) || delim.length !== header.length) return null;
  const cols = header.length;
  const align: Align[] = delim.map((d) => (d.startsWith(":") && d.endsWith(":") ? "center" : d.endsWith(":") ? "right" : d.startsWith(":") ? "left" : null));
  const fit = (r: string[]) => Array.from({ length: cols }, (_, i) => r[i] ?? "");
  const widths = delim.map((d) => Math.max(3, d.replace(/:/g, "").length));
  return { rows: [header, ...lines.slice(2).map((l) => fit(splitRow(l)))], align, widths };
}

const cell = (v: string) => v.replace(/\n/g, " ").replace(/\|/g, "\\|");

export function serializeTable(m: TableModel): string {
  const line = (r: string[]) => "| " + r.map(cell).join(" | ") + " |";
  const delim = "| " + m.align.map((a, i) => {
    const d = "-".repeat(Math.max(3, Math.round(m.widths[i] ?? 3)));
    return a === "center" ? `:${d}:` : a === "right" ? `${d}:` : a === "left" ? `:${d}` : d;
  }).join(" | ") + " |";
  return [line(m.rows[0] ?? []), delim, ...m.rows.slice(1).map(line)].join("\n");
}

export const columns = (m: TableModel): number => m.align.length;

export function newTable(rows: number, cols: number): TableModel {
  return { rows: Array.from({ length: rows }, () => Array<string>(cols).fill("")), align: Array<Align>(cols).fill(null), widths: Array<number>(cols).fill(3) };
}

const clone = (m: TableModel): TableModel => ({ rows: m.rows.map((r) => [...r]), align: [...m.align], widths: [...m.widths] });

/** A new empty row so that it becomes row `at` (1..rows; the header is row 0 and stays the header). */
export function insertRow(m: TableModel, at: number): TableModel {
  const r = clone(m);
  r.rows.splice(Math.max(1, Math.min(at, r.rows.length)), 0, Array<string>(columns(m)).fill(""));
  return r;
}

export function duplicateRow(m: TableModel, row: number): TableModel {
  const r = clone(m);
  if (row < 1 || row >= r.rows.length) return r;
  r.rows.splice(row + 1, 0, [...(r.rows[row] as string[])]);
  return r;
}

/** Removes a body row. The header cannot be removed. */
export function deleteRow(m: TableModel, row: number): TableModel {
  const r = clone(m);
  if (row >= 1 && row < r.rows.length) r.rows.splice(row, 1);
  return r;
}

/** Moves a body row to position `to` (also a body position). */
export function moveRow(m: TableModel, row: number, to: number): TableModel {
  const r = clone(m);
  if (row < 1 || row >= r.rows.length || to < 1 || to >= r.rows.length || row === to) return r;
  r.rows.splice(to, 0, ...r.rows.splice(row, 1));
  return r;
}

export function insertColumn(m: TableModel, at: number): TableModel {
  const r = clone(m);
  const i = Math.max(0, Math.min(at, columns(m)));
  r.rows.forEach((row) => row.splice(i, 0, ""));
  r.align.splice(i, 0, null);
  r.widths.splice(i, 0, Math.max(3, Math.round(m.widths.reduce((a, b) => a + b, 0) / Math.max(1, m.widths.length)))); // as wide as the average column
  return r;
}

/** Removes a column; the last remaining column cannot be removed. */
export function deleteColumn(m: TableModel, col: number): TableModel {
  const r = clone(m);
  if (columns(m) <= 1 || col < 0 || col >= columns(m)) return r;
  r.rows.forEach((row) => row.splice(col, 1));
  r.align.splice(col, 1);
  r.widths.splice(col, 1);
  return r;
}

export function moveColumn(m: TableModel, col: number, to: number): TableModel {
  const r = clone(m);
  const n = columns(m);
  if (col < 0 || col >= n || to < 0 || to >= n || col === to) return r;
  r.rows.forEach((row) => row.splice(to, 0, ...row.splice(col, 1)));
  r.align.splice(to, 0, ...r.align.splice(col, 1));
  r.widths.splice(to, 0, ...r.widths.splice(col, 1));
  return r;
}

export function setAlign(m: TableModel, col: number, a: Align): TableModel {
  const r = clone(m);
  if (col >= 0 && col < columns(m)) r.align[col] = a;
  return r;
}

export function setWidths(m: TableModel, widths: number[]): TableModel {
  const r = clone(m);
  if (widths.length === columns(m)) r.widths = widths.map((w) => Math.max(3, Math.round(w)));
  return r;
}

/** The table without the lines after it that are plain text. In Markdown a table runs on until a blank line, so a line typed right under
 *  the last row is read as one more row; here a table ends at its last line with a `|`, and what comes after stays text. */
export function trimTableSource(source: string): string {
  const lines = source.split("\n");
  let last = lines.length - 1;
  while (last > 1 && !(lines[last] as string).includes("|")) last--;
  return lines.slice(0, last + 1).join("\n");
}
