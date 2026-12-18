// The table editor (as in Notion): a grid of cells you type in, a blue outline on the active cell, grips for its row and
// column that open a menu, "+" bars to add a row or a column, and Tab / Enter / arrows to move around. The note stays a
// plain Markdown table: every change is written back to the text, and the grid is drawn from it.

import { syntaxTree } from "@codemirror/language";
import { type EditorView, WidgetType } from "@codemirror/view";
import { popMenu } from "./popmenu";
import { icon } from "./icons";
import { type Align, columns, deleteColumn, deleteRow, duplicateRow, insertColumn, insertRow, moveColumn, moveRow, parseTable, serializeTable, setAlign, setWidths, trimTableSource, type TableModel } from "./tables";

/** Where to put the caret in the next table that gets drawn (after adding a row, a column or a new table). */
let pending: { row: number; col: number } | null = null;
export const focusTableCell = (row: number, col: number): void => { pending = { row, col }; };

const cellsOf = (wrap: HTMLElement): HTMLTextAreaElement[][] => [...wrap.querySelectorAll("tr")].map((tr) => [...tr.querySelectorAll<HTMLTextAreaElement>("textarea.tbl-cell")]);

/** A cell is as tall as its text: it wraps, and grows by itself. */
const fit = (t: HTMLTextAreaElement): void => { t.style.height = "auto"; t.style.height = `${t.scrollHeight}px`; };

function readModel(wrap: HTMLElement): TableModel {
  return { rows: cellsOf(wrap).map((r) => r.map((i) => i.value)), align: JSON.parse(wrap.dataset.align ?? "[]") as Align[], widths: JSON.parse(wrap.dataset.widths ?? "[]") as number[] };
}

export class TableWidget extends WidgetType {
  constructor(readonly source: string, readonly editable: boolean) { super(); }
  override eq(o: TableWidget): boolean { return o.source === this.source && o.editable === this.editable; }
  override ignoreEvent(): boolean { return true; }

  /** Typing already put the text in the cells: keep the grid (and the caret in it) when it shows what the text says. */
  override updateDOM(dom: HTMLElement): boolean {
    const m = parseTable(this.source);
    if (!m || !(dom instanceof HTMLElement) || !dom.classList.contains("tbl")) return false;
    const cur = cellsOf(dom);
    const same = cur.length === m.rows.length && m.rows.every((r, i) => r.length === (cur[i]?.length ?? -1) && r.every((v, j) => cur[i]?.[j]?.value === v));
    // A different width means the grid has to be drawn again (our own resizing has already set it).
    if (same && dom.dataset.widths === JSON.stringify(m.widths)) { dom.dataset.align = JSON.stringify(m.align); return true; }
    return false;
  }

  override destroy(dom: HTMLElement): void { (dom as HTMLElement & { _ro?: ResizeObserver })._ro?.disconnect(); }

  override toDOM(view: EditorView): HTMLElement {
    const m: TableModel = parseTable(this.source) ?? { rows: [[""]], align: [null], widths: [3] };
    const editable = this.editable;
    const wrap = document.createElement("div");
    wrap.className = "md-block tbl";
    wrap.dataset.align = JSON.stringify(m.align);
    wrap.dataset.widths = JSON.stringify(m.widths);

    const scroll = document.createElement("div");
    scroll.className = "tbl-scroll";
    const inner = document.createElement("div");
    inner.className = "tbl-inner";
    const table = document.createElement("table");
    table.className = "tbl-table";
    table.style.minWidth = `${columns(m) * 90}px`;
    const group = document.createElement("colgroup");
    const total = m.widths.reduce((a, b) => a + b, 0) || 1;
    m.widths.forEach((w) => { const col = document.createElement("col"); col.style.width = `${(w / total) * 100}%`; group.append(col); });
    table.append(group);
    const body = document.createElement("tbody");
    m.rows.forEach((row, r) => {
      const tr = document.createElement("tr");
      if (r === 0) tr.className = "tbl-head";
      row.forEach((value, c) => {
        const td = document.createElement("td");
        const input = document.createElement("textarea");
        input.className = "tbl-cell";
        input.rows = 1;
        input.value = value;
        input.readOnly = !editable;
        input.spellcheck = true;
        input.setAttribute("aria-label", `${r === 0 ? "Header" : "Row " + r}, column ${c + 1}`);
        const a = m.align[c];
        if (a) input.style.textAlign = a;
        td.append(input);
        tr.append(td);
      });
      body.append(tr);
    });
    table.append(body);
    inner.append(table);
    scroll.append(inner);
    wrap.append(scroll);
    if (editable) this.wire(view, wrap, inner);
    // Heights need the grid to be in the page: fit every cell once it is, and again when the width changes.
    const refit = (): void => { cellsOf(wrap).flat().forEach(fit); wrap.dispatchEvent(new CustomEvent("tbl-layout")); };
    requestAnimationFrame(refit);
    const ro = new ResizeObserver(() => requestAnimationFrame(refit));
    ro.observe(scroll);
    (wrap as HTMLElement & { _ro?: ResizeObserver })._ro = ro;
    if (pending) {
      const p = pending;
      pending = null;
      requestAnimationFrame(() => { const i = cellsOf(wrap)[p.row]?.[p.col]; i?.focus(); i?.select(); });
    }
    return wrap;
  }

  private wire(view: EditorView, wrap: HTMLElement, inner: HTMLElement): void {
    const button = (cls: string, title: string, ico?: string): HTMLButtonElement => {
      const b = document.createElement("button");
      b.type = "button"; b.className = cls; b.title = title; b.setAttribute("aria-label", title);
      if (ico) b.append(icon(ico));
      b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the caret in the cell
      return b;
    };

    /** The part of the text this table occupies. */
    const range = (): { from: number; to: number } | null => {
      const at = view.posAtDOM(wrap);
      for (let n: ReturnType<ReturnType<typeof syntaxTree>["resolve"]> | null = syntaxTree(view.state).resolve(at, 1); n; n = n.parent) if (n.name === "Table") return { from: n.from, to: n.from + trimTableSource(view.state.sliceDoc(n.from, n.to)).length };
      return null;
    };
    const commit = (m: TableModel, focus?: { row: number; col: number }, type = false): void => {
      const r = range();
      if (!r) return;
      if (focus) focusTableCell(focus.row, focus.col);
      view.dispatch({ changes: { from: r.from, to: r.to, insert: serializeTable(m) }, userEvent: type ? "input.type" : "input" });
    };
    const where = (el: Element | null): { row: number; col: number } | null => {
      const g = cellsOf(wrap);
      for (let r = 0; r < g.length; r++) { const c = g[r]?.indexOf(el as HTMLTextAreaElement) ?? -1; if (c >= 0) return { row: r, col: c }; }
      return null;
    };
    const focusAt = (row: number, col: number, end = false): void => {
      const i = cellsOf(wrap)[row]?.[col];
      if (!i) return;
      i.focus();
      const p = end ? i.value.length : 0;
      i.setSelectionRange(p, p);
    };
    const leave = (after: boolean): void => {
      const r = range();
      if (!r) return;
      const tail = view.state.sliceDoc(r.to, Math.min(view.state.doc.length, r.to + 2));
      // Below the table: the line after its blank separator; at the end of the note make that blank line and a line to write on.
      if (after && (tail === "" || tail === "\n")) {
        view.dispatch({ changes: { from: r.to, insert: tail === "" ? "\n\n" : "\n" }, selection: { anchor: r.to + 2 }, userEvent: "input", scrollIntoView: true });
        view.focus();
        return;
      }
      const pos = after ? Math.min(view.state.doc.length, r.to + (tail === "\n\n" ? 2 : 1)) : Math.max(0, r.from - 1);
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true });
      view.focus();
    };

    /** True when the text of a cell runs over more than one line (then the arrows first move inside it). */
    const wrapped = (t: HTMLTextAreaElement): boolean => t.scrollHeight > (parseFloat(getComputedStyle(t).lineHeight) || 21) * 1.6;

    // typing and moving around
    wrap.addEventListener("input", (e) => { const t = e.target as HTMLElement; if (t.classList.contains("tbl-cell")) { fit(t as HTMLTextAreaElement); wrap.dispatchEvent(new CustomEvent("tbl-layout")); commit(readModel(wrap), undefined, true); } });
    wrap.addEventListener("keydown", (e) => {
      const input = e.target;
      if (!(input instanceof HTMLTextAreaElement)) return;
      const at = where(input);
      if (!at) return;
      const g = cellsOf(wrap);
      const rows = g.length, cols = g[0]?.length ?? 1;
      const m = readModel(wrap);
      const go = (row: number, col: number, end = false) => { e.preventDefault(); focusAt(row, col, end); };
      if (e.key === "Tab") {
        e.preventDefault();
        if (!e.shiftKey) {
          if (at.col < cols - 1) focusAt(at.row, at.col + 1);
          else if (at.row < rows - 1) focusAt(at.row + 1, 0);
          else commit(insertRow(m, rows), { row: rows, col: 0 });
        } else if (at.col > 0) focusAt(at.row, at.col - 1);
        else if (at.row > 0) focusAt(at.row - 1, cols - 1);
      } else if (e.key === "Enter") {
        e.preventDefault();
        if (at.row < rows - 1) focusAt(at.row + 1, at.col);
        else commit(insertRow(m, rows), { row: rows, col: at.col });
      } else if (e.key === "ArrowDown" && (input.selectionEnd === input.value.length || !wrapped(input))) { if (at.row < rows - 1) go(at.row + 1, at.col); else { e.preventDefault(); leave(true); } }
      else if (e.key === "ArrowUp" && (input.selectionStart === 0 || !wrapped(input))) { if (at.row > 0) go(at.row - 1, at.col); else { e.preventDefault(); leave(false); } }
      else if (e.key === "ArrowRight" && input.selectionStart === input.value.length && input.selectionEnd === input.value.length && at.col < cols - 1) go(at.row, at.col + 1);
      else if (e.key === "ArrowLeft" && input.selectionStart === 0 && input.selectionEnd === 0 && at.col > 0) go(at.row, at.col - 1, true);
      else if (e.key === "Escape") { e.preventDefault(); leave(true); }
    });

    // the grips for the active cell's column and row (grey bars on its top and left edge, as in Notion)
    const colGrip = button("tbl-grip tbl-grip-col", "Column options");
    const rowGrip = button("tbl-grip tbl-grip-row", "Row options");
    colGrip.hidden = rowGrip.hidden = true;
    inner.append(colGrip, rowGrip);
    let current: { row: number; col: number } | null = null;
    const place = (): void => {
      const i = current ? cellsOf(wrap)[current.row]?.[current.col] : undefined;
      if (!i) { colGrip.hidden = rowGrip.hidden = true; return; }
      const td = i.parentElement as HTMLElement;
      colGrip.hidden = rowGrip.hidden = false;
      colGrip.style.left = `${td.offsetLeft + td.offsetWidth / 2 - 12}px`;
      colGrip.style.top = `${td.offsetTop - 4}px`;
      rowGrip.style.top = `${td.offsetTop + td.offsetHeight / 2 - 12}px`;
      rowGrip.style.left = `${td.offsetLeft - 4}px`;
    };
    wrap.addEventListener("focusin", (e) => { const w = where(e.target as Element); if (w) { current = w; place(); } });
    wrap.addEventListener("focusout", () => { setTimeout(() => { if (!wrap.contains(document.activeElement) && !document.querySelector(".cm-popmenu")) { current = null; place(); } }, 0); });

    colGrip.addEventListener("click", () => {
      if (!current) return;
      const col = current.col, m = readModel(wrap), last = columns(m) - 1;
      const align = (a: Align) => () => commit(setAlign(m, col, a), { row: current?.row ?? 0, col });
      popMenu(colGrip, [
        { label: "Insert left", icon: "arrow-left", run: () => commit(insertColumn(m, col), { row: current?.row ?? 0, col }) },
        { label: "Insert right", icon: "arrow-right", run: () => commit(insertColumn(m, col + 1), { row: current?.row ?? 0, col: col + 1 }) },
        { label: "Move left", icon: "arrow-left", disabled: col === 0, run: () => commit(moveColumn(m, col, col - 1), { row: current?.row ?? 0, col: col - 1 }) },
        { label: "Move right", icon: "arrow-right", disabled: col === last, run: () => commit(moveColumn(m, col, col + 1), { row: current?.row ?? 0, col: col + 1 }) },
        { label: "Align left", run: align("left") }, { label: "Align center", run: align("center") }, { label: "Align right", run: align("right") },
        { label: "Delete column", icon: "trash-2", danger: true, disabled: columns(m) <= 1, run: () => commit(deleteColumn(m, col), { row: current?.row ?? 0, col: Math.min(col, last - 1) }) },
      ], () => focusAt(current?.row ?? 0, current?.col ?? 0, true));
    });
    rowGrip.addEventListener("click", () => {
      if (!current) return;
      const row = current.row, m = readModel(wrap), last = m.rows.length - 1, c = current.col;
      popMenu(rowGrip, [
        { label: "Insert above", icon: "arrow-up", disabled: row === 0, run: () => commit(insertRow(m, row), { row, col: c }) },
        { label: "Insert below", icon: "arrow-down", run: () => commit(insertRow(m, row + 1), { row: row + 1, col: c }) },
        { label: "Duplicate", icon: "copy", disabled: row === 0, run: () => commit(duplicateRow(m, row), { row: row + 1, col: c }) },
        { label: "Move up", icon: "arrow-up", disabled: row <= 1, run: () => commit(moveRow(m, row, row - 1), { row: row - 1, col: c }) },
        { label: "Move down", icon: "arrow-down", disabled: row === 0 || row === last, run: () => commit(moveRow(m, row, row + 1), { row: row + 1, col: c }) },
        { label: "Delete row", icon: "trash-2", danger: true, disabled: row === 0, run: () => commit(deleteRow(m, row), { row: Math.min(row, last - 1), col: c }) },
      ], () => focusAt(current?.row ?? 0, current?.col ?? 0, true));
    });

    // Drag the line between two columns to make one wider and the other narrower. The widths are kept in the Markdown (dashes of the delimiter line).
    const table = inner.querySelector("table") as HTMLTableElement;
    const handles: HTMLElement[] = [];
    const placeHandles = (): void => {
      const firstRow = table.rows[0];
      if (!firstRow) return;
      handles.forEach((h, i) => {
        const td = firstRow.cells[i] as HTMLElement | undefined;
        if (!td) return;
        h.style.left = `${td.offsetLeft + td.offsetWidth - 4}px`;
        h.style.height = `${table.offsetHeight}px`;
      });
    };
    const cols = [...table.querySelectorAll("col")] as HTMLElement[];
    for (let i = 0; i < cols.length - 1; i++) {
      const h = document.createElement("div");
      h.className = "tbl-resize";
      h.title = "Drag to resize the column";
      h.addEventListener("pointerdown", (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        h.setPointerCapture(e.pointerId);
        const px = [...(table.rows[0]?.cells ?? [])].map((c) => c.offsetWidth);
        const startX = e.clientX, a = px[i] ?? 0, b = px[i + 1] ?? 0, sum = px.reduce((x, y) => x + y, 0);
        const min = 60;
        const set = (list: number[]) => list.forEach((w, k) => { (cols[k] as HTMLElement).style.width = `${(w / sum) * 100}%`; });
        h.classList.add("dragging");
        const move = (ev: PointerEvent): void => {
          const dx = Math.max(min - a, Math.min(b - min, ev.clientX - startX));
          const next = [...px]; next[i] = a + dx; next[i + 1] = b - dx;
          set(next);
          cellsOf(wrap).flat().forEach(fit);
          placeHandles(); place();
        };
        const up = (): void => {
          h.classList.remove("dragging");
          h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up);
          const now = [...(table.rows[0]?.cells ?? [])].map((c) => c.offsetWidth);
          const dashes = now.map((w) => Math.max(3, Math.round((w / sum) * now.length * 10)));
          const m = setWidths(readModel(wrap), dashes);
          wrap.dataset.widths = JSON.stringify(m.widths); // our own resizing: the grid already looks like this
          commit(m);
        };
        h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
      });
      handles.push(h);
      inner.append(h);
    }
    wrap.addEventListener("tbl-layout", () => { placeHandles(); place(); });

    // "+" bars: a row under the table, a column at its right edge
    const addRow = button("tbl-addrow", "Add a row", "plus");
    addRow.addEventListener("click", () => { const m = readModel(wrap); commit(insertRow(m, m.rows.length), { row: m.rows.length, col: 0 }); });
    const addCol = button("tbl-addcol", "Add a column", "plus");
    addCol.addEventListener("click", () => { const m = readModel(wrap); commit(insertColumn(m, columns(m)), { row: 0, col: columns(m) }); });
    inner.append(addRow, addCol); // inside the grid's own box: as wide / as tall as the table, never wider or clipped
    const sizeBars = (): void => { addCol.style.height = `${table.offsetHeight}px`; };
    wrap.addEventListener("tbl-layout", sizeBars);
  }
}
