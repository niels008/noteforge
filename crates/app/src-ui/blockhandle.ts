// Notion-style block handle for the note editor: hover a line and a "+" and a grip appear in the left margin.
// "+" starts the / menu on a new line, the grip drags the block to another place, and clicking it (or ⌘/) opens
// a menu: Turn into, Duplicate, Move up / down, Delete. A "block" is a line, a list item with what is indented under
// it, or a whole table / code block. The note stays plain Markdown; everything here only edits the text.

import { syntaxTree } from "@codemirror/language";
import { type EditorState } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import { moveLines, toggleLinePrefix, wordCount, type TextEdit } from "./editing";
import { icon } from "./icons";
import { trimTableSource } from "./tables";

const ITEM = /^(\s*)([-*+]|\d+\.)\s/;

/** First and last line (1-based) of the block that holds line `n`. */
export function blockRange(state: EditorState, n: number): [number, number] {
  const line = state.doc.line(n);
  const tree = syntaxTree(state);
  for (let node: typeof tree.topNode | null = tree.resolve(line.from, 1); node; node = node.parent) {
    if (node.name === "FencedCode" || node.name === "Table" || node.name === "CodeBlock") {
      const end = node.name === "Table" ? node.from + trimTableSource(state.sliceDoc(node.from, node.to)).length : node.to; // text under a table is not part of it
      return [state.doc.lineAt(node.from).number, state.doc.lineAt(end).number];
    }
  }
  const m = ITEM.exec(line.text);
  if (!m) return [n, n];
  const indent = (m[1] ?? "").length;
  let end = n;
  while (end < state.doc.lines) {
    const next = state.doc.line(end + 1);
    if (!next.text.trim() || (/^\s*/.exec(next.text)?.[0].length ?? 0) <= indent) break;
    end++;
  }
  return [n, end];
}

/** Replaces the document with `r.value`, changing only the part that differs (keeps undo and the cursor sensible). */
function apply(view: EditorView, r: TextEdit): void {
  const old = view.state.doc.toString();
  let a = 0;
  while (a < old.length && a < r.value.length && old[a] === r.value[a]) a++;
  let b = 0;
  while (b < old.length - a && b < r.value.length - a && old[old.length - 1 - b] === r.value[r.value.length - 1 - b]) b++;
  view.dispatch({ changes: { from: a, to: old.length - b, insert: r.value.slice(a, r.value.length - b) }, selection: { anchor: r.end }, userEvent: "input", scrollIntoView: true }); // a caret, not a selection: a selected line shows its raw Markdown
}

class Hint extends WidgetType {
  override eq(): boolean { return true; }
  override toDOM(): HTMLElement { const s = document.createElement("span"); s.className = "cm-line-hint"; s.textContent = "Press / to insert blocks"; return s; }
  override ignoreEvent(): boolean { return true; }
}

const TURN_INTO: { label: string; prefix: string }[] = [
  { label: "Text", prefix: "" },
  { label: "Heading 1", prefix: "# " },
  { label: "Heading 2", prefix: "## " },
  { label: "Heading 3", prefix: "### " },
  { label: "Bulleted list", prefix: "- " },
  { label: "Numbered list", prefix: "1. " },
  { label: "To-do list", prefix: "- [ ] " },
  { label: "Quote", prefix: "> " },
  { label: "Code block", prefix: "```" },
];

interface MenuItem { label: string; icon: string; hint?: string; sub?: boolean; run(): void }

class BlockUi {
  decorations: DecorationSet = Decoration.none;
  private handle: HTMLElement;
  private line: number | null = null; // 1-based line the handle sits at
  private menu: HTMLElement | null = null;
  private dragging = false;
  /** Lines (1-based, inclusive) of the block that is open in the menu or being dragged: highlighted like Notion does. */
  private marked: { from: number; to: number; cls: string } | null = null;
  private tip: HTMLElement | null = null;
  private readonly onDocDown = (e: PointerEvent) => { if (this.menu && !this.menu.contains(e.target as Node)) this.closeMenu(); };

  constructor(readonly view: EditorView) {
    const plus = this.button("plus", "Add a block", (e) => this.addBlock(e.altKey));
    const grip = this.button("grip-vertical", "Drag to move, click to open the menu", () => undefined);
    grip.removeAttribute("title");
    grip.classList.add("cm-grip");
    plus.addEventListener("mouseenter", () => { if (!this.menu && !this.dragging) this.showTip(plus, "Click", "to add a block below", "Alt-click", "to add a block above"); });
    grip.addEventListener("mouseenter", () => { if (!this.menu && !this.dragging) this.showTip(grip, "Drag", "to move", "Click", "or ⌘/ to open menu"); });
    for (const b of [plus, grip]) { b.addEventListener("mouseleave", () => this.hideTip()); b.addEventListener("pointerdown", () => this.hideTip()); }
    this.handle = document.createElement("div");
    this.handle.className = "cm-blockhandle";
    this.handle.hidden = true;
    this.handle.append(plus, grip);
    view.dom.append(this.handle);
    this.watchGrip(grip);
    view.dom.addEventListener("mousemove", this.onMove);
    view.dom.addEventListener("mouseleave", this.onLeave);
    view.scrollDOM.addEventListener("scroll", this.reposition);
    document.addEventListener("pointerdown", this.onDocDown, true);
    this.decorations = this.hint();
  }

  update(u: ViewUpdate): void {
    if (u.docChanged && this.line !== null) this.line = Math.min(this.line, u.state.doc.lines);
    if (u.docChanged || u.selectionSet || u.focusChanged) this.decorations = this.hint();
    if (u.docChanged || u.geometryChanged || u.viewportChanged) this.reposition();
  }

  destroy(): void {
    this.menu?.remove(); this.menu = null;
    this.hideTip();
    this.view.dom.removeEventListener("mousemove", this.onMove);
    this.view.dom.removeEventListener("mouseleave", this.onLeave);
    this.view.scrollDOM.removeEventListener("scroll", this.reposition);
    document.removeEventListener("pointerdown", this.onDocDown, true);
    this.handle.remove();
  }

  // ---- the hint on an empty line --------------------------------------------------------------------

  private hint(): DecorationSet {
    const { state } = this.view;
    const out: ReturnType<ReturnType<typeof Decoration.line>["range"]>[] = [];
    const m = this.marked;
    if (m && m.to <= state.doc.lines) for (let n = m.from; n <= m.to; n++) out.push(Decoration.line({ class: m.cls }).range(state.doc.line(n).from));
    const s = state.selection.main;
    if (this.view.hasFocus && s.empty && !state.readOnly) {
      const line = state.doc.lineAt(s.head);
      if (line.length === 0) out.push(Decoration.widget({ widget: new Hint(), side: 1 }).range(line.from));
    }
    return Decoration.set(out, true);
  }

  private mark(m: { from: number; to: number; cls: string } | null): void {
    this.marked = m;
    this.decorations = this.hint();
    this.view.dispatch({}); // an empty update makes the editor read the new decorations
  }

  // ---- tooltips and the drag preview -----------------------------------------------------------------

  private showTip(anchor: HTMLElement, first: string, rest: string, second: string, restSecond: string): void {
    this.hideTip();
    const tip = document.createElement("div");
    tip.className = "cm-tip";
    for (const [b, t] of [[first, rest], [second, restSecond]] as const) {
      const row = document.createElement("div");
      const strong = document.createElement("strong");
      strong.textContent = b;
      row.append(strong, " " + t);
      tip.append(row);
    }
    document.body.append(tip);
    const r = anchor.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(r.left - 8, window.innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${r.bottom + 6}px`;
    this.tip = tip;
  }

  private hideTip(): void { this.tip?.remove(); this.tip = null; }

  // ---- the handle -----------------------------------------------------------------------------------

  private button(name: string, title: string, onClick: (e: MouseEvent) => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button"; b.title = title; b.setAttribute("aria-label", title);
    b.append(icon(name));
    b.addEventListener("mousedown", (e) => e.preventDefault()); // keep the editor's selection and focus
    b.addEventListener("click", onClick);
    return b;
  }

  private readonly onMove = (e: MouseEvent) => {
    if (this.menu || this.dragging || this.view.state.readOnly) return;
    if (e.target instanceof Node && this.handle.contains(e.target)) return;
    const box = this.view.contentDOM.getBoundingClientRect();
    const pos = this.view.posAtCoords({ x: box.left + 8, y: e.clientY }, false);
    const n = this.view.state.doc.lineAt(pos).number;
    if (n !== this.line) { this.line = n; this.reposition(); }
  };

  private readonly onLeave = () => { if (!this.menu && !this.dragging) { this.line = null; this.handle.hidden = true; } };

  // Layout is read in CodeMirror's measure phase: reading it during an update throws and switches the plugin off.
  private readonly reposition = () => {
    this.view.requestMeasure({
      key: this,
      read: (view): number | null => {
        if (this.line === null || this.line > view.state.doc.lines) return null;
        const at = view.coordsAtPos(view.state.doc.line(this.line).from);
        const dom = view.dom.getBoundingClientRect();
        if (!at || at.top < dom.top - 4 || at.top > dom.bottom) return null;
        return at.top - dom.top + (at.bottom - at.top - 24) / 2;
      },
      write: (top) => {
        this.handle.hidden = top === null;
        if (top !== null) this.handle.style.top = `${top}px`;
      },
    });
  };

  /** "+": a new empty line below (Alt: above) the block with a "/" typed, so the block menu of the editor opens. */
  private addBlock(above: boolean): void {
    if (this.line === null) return;
    const { state } = this.view;
    const [first, last] = blockRange(state, this.line);
    const at = state.doc.line(last);
    const here = state.doc.line(this.line);
    if (above) {
      const top = state.doc.line(first).from;
      this.view.dispatch({ changes: { from: top, insert: "/\n" }, selection: { anchor: top + 1 }, userEvent: "input.type" });
    } else if (here.length === 0 && last === this.line) {
      this.view.dispatch({ changes: { from: here.from, insert: "/" }, selection: { anchor: here.from + 1 }, userEvent: "input.type" });
    } else {
      this.view.dispatch({ changes: { from: at.to, insert: "\n/" }, selection: { anchor: at.to + 2 }, userEvent: "input.type" });
    }
    this.view.focus();
  }

  // ---- dragging a block ----------------------------------------------------------------------------

  private watchGrip(grip: HTMLElement): void {
    let startY = 0, moved = false, target: number | null = null;
    const indicator = document.createElement("div");
    indicator.className = "cm-drop-line";
    let ghost: HTMLElement | null = null;
    const cleanup = () => { indicator.remove(); ghost?.remove(); ghost = null; this.dragging = false; grip.classList.remove("dragging"); if (this.marked?.cls === "cm-block-dragging") this.mark(null); };

    grip.addEventListener("pointerdown", (e) => {
      if (e.button !== 0 || this.line === null) return;
      e.preventDefault();
      grip.setPointerCapture(e.pointerId);
      startY = e.clientY; moved = false; target = null;
    });
    grip.addEventListener("pointermove", (e) => {
      if (!grip.hasPointerCapture(e.pointerId) || this.line === null) return;
      if (!moved && Math.abs(e.clientY - startY) < 4) return;
      if (!moved) {
        moved = true; this.dragging = true; this.hideTip(); grip.classList.add("dragging"); this.view.dom.append(indicator);
        const [a, b] = blockRange(this.view.state, this.line);
        ghost = document.createElement("div");
        ghost.className = "cm-drag-ghost";
        ghost.textContent = this.view.state.sliceDoc(this.view.state.doc.line(a).from, this.view.state.doc.line(b).to).split("\n").slice(0, 4).join("\n");
        document.body.append(ghost);
        this.mark({ from: a, to: b, cls: "cm-block-dragging" });
      }
      if (ghost) { ghost.style.left = `${e.clientX + 14}px`; ghost.style.top = `${e.clientY + 8}px`; }
      const { state } = this.view;
      const box = this.view.contentDOM.getBoundingClientRect();
      const pos = this.view.posAtCoords({ x: box.left + 8, y: e.clientY }, false);
      const line = state.doc.lineAt(pos);
      const block = this.view.lineBlockAt(line.from);
      const y = e.clientY - (this.view.documentTop + block.top);
      const before = y < block.height / 2;
      target = before ? line.number - 1 : line.number; // 0-based index of the line the block goes before
      const dom = this.view.dom.getBoundingClientRect();
      indicator.style.top = `${this.view.documentTop + (before ? block.top : block.bottom) - dom.top}px`;
    });
    grip.addEventListener("pointerup", (e) => {
      if (grip.hasPointerCapture(e.pointerId)) grip.releasePointerCapture(e.pointerId);
      const wasDrag = moved;
      cleanup();
      if (this.line === null) return;
      if (!wasDrag) { this.openMenu(grip); return; }
      if (target === null) return;
      const [a, b] = blockRange(this.view.state, this.line);
      const r = moveLines(this.view.state.doc.toString(), a - 1, b - 1, target);
      if (r) { apply(this.view, r); this.line = this.view.state.doc.lineAt(r.start).number; this.reposition(); this.view.focus(); }
    });
    grip.addEventListener("pointercancel", cleanup);
  }

  // ---- the menu -------------------------------------------------------------------------------------

  /** ⌘/ : the menu for the line the cursor is on. */
  openAtCursor(): void {
    this.line = this.view.state.doc.lineAt(this.view.state.selection.main.head).number;
    this.reposition();
    this.handle.hidden = false;
    this.openMenu(this.handle.querySelector<HTMLElement>(".cm-grip") ?? this.handle);
  }

  private closeMenu(): void {
    this.menu?.remove();
    const was = this.menu !== null;
    this.menu = null;
    if (was && this.marked?.cls === "cm-block-selected") this.mark(null);
  }

  private openMenu(anchor: HTMLElement): void {
    if (this.line === null) return;
    this.closeMenu();
    const view = this.view;
    const line = this.line;
    const [a, b] = blockRange(view.state, line);
    const doc = () => view.state.doc.toString();
    const done = () => { this.closeMenu(); view.focus(); };

    const turnInto = (prefix: string): void => {
      const first = view.state.doc.line(a);
      if (prefix === "```") {
        const last = view.state.doc.line(b);
        view.dispatch({ changes: [{ from: first.from, insert: "```\n" }, { from: last.to, insert: "\n```" }], userEvent: "input" });
      } else apply(view, toggleLinePrefix(doc(), first.from, first.from, prefix, true));
      done();
    };
    const duplicate = (): void => {
      const text = view.state.sliceDoc(view.state.doc.line(a).from, view.state.doc.line(b).to);
      const at = view.state.doc.line(b).to;
      view.dispatch({ changes: { from: at, insert: "\n" + text }, selection: { anchor: at + 1 + text.length }, userEvent: "input" });
      done();
    };
    const move = (dir: -1 | 1): void => {
      const r = moveLines(doc(), a - 1, b - 1, dir < 0 ? a - 2 : b + 1);
      if (r) { apply(view, r); this.line = view.state.doc.lineAt(r.start).number; this.reposition(); }
      done();
    };
    const remove = (): void => {
      const from = a === 1 ? 0 : view.state.doc.line(a).from - 1;
      const to = a === 1 ? (b === view.state.doc.lines ? view.state.doc.length : view.state.doc.line(b).to + 1) : view.state.doc.line(b).to;
      view.dispatch({ changes: { from, to }, selection: { anchor: Math.min(from, view.state.doc.length - (to - from)) }, userEvent: "delete" });
      done();
    };

    const turnItems: MenuItem[] = TURN_INTO.map((t) => ({ label: t.label, icon: "repeat", run: () => turnInto(t.prefix) }));
    let submenu = false;
    const top: MenuItem[] = [
      { label: "Turn into", icon: "repeat", sub: true, run: () => { submenu = true; paint(); } },
      { label: "Duplicate", icon: "copy", hint: "⌘D", run: duplicate },
      { label: "Move up", icon: "arrow-up", hint: "⌥↑", run: () => move(-1) },
      { label: "Move down", icon: "arrow-down", hint: "⌥↓", run: () => move(1) },
      { label: "Delete", icon: "trash-2", hint: "⌫", run: remove },
    ];

    const root = document.createElement("div");
    root.className = "cm-blockmenu";
    root.setAttribute("role", "menu");
    const search = document.createElement("input");
    search.type = "text"; search.placeholder = "Search actions…"; search.setAttribute("aria-label", "Search actions"); search.autocomplete = "off";
    const list = document.createElement("div");
    list.className = "cm-blockmenu-list";
    const text = view.state.sliceDoc(view.state.doc.line(a).from, view.state.doc.line(b).to);
    const foot = document.createElement("div");
    foot.className = "cm-blockmenu-foot";
    const words = wordCount(text);
    foot.textContent = `${words} word${words === 1 ? "" : "s"}, ${text.length} character${text.length === 1 ? "" : "s"}`;
    root.append(search, list, foot);

    let shown: MenuItem[] = [];
    let active = 0;
    const paint = (): void => {
      const q = search.value.trim().toLowerCase();
      shown = q ? [...turnItems.map((t) => ({ ...t, label: `Turn into ${t.label}` })), ...top.filter((t) => !t.sub)].filter((i) => i.label.toLowerCase().includes(q)) : submenu ? turnItems : top;
      active = Math.min(active, Math.max(0, shown.length - 1));
      list.replaceChildren(...(submenu && !q ? [Object.assign(document.createElement("div"), { className: "cm-blockmenu-title", textContent: "Turn into" })] : []),
        ...shown.map((it, i) => {
          const row = document.createElement("button");
          row.type = "button"; row.className = "cm-blockmenu-item" + (i === active ? " active" : ""); row.setAttribute("role", "menuitem");
          const label = document.createElement("span");
          label.textContent = it.label;
          row.append(icon(it.icon), label);
          if (it.hint) { const h = document.createElement("span"); h.className = "hint"; h.textContent = it.hint; row.append(h); }
          if (it.sub) row.append(icon("chevron-right"));
          row.addEventListener("mousedown", (e) => e.preventDefault());
          row.addEventListener("mousemove", () => { if (active !== i) { active = i; paint(); } });
          row.addEventListener("click", () => it.run());
          return row;
        }));
      if (!shown.length) list.append(Object.assign(document.createElement("div"), { className: "cm-blockmenu-title", textContent: "No actions found" }));
    };
    search.addEventListener("input", () => { active = 0; paint(); });
    root.addEventListener("keydown", (e) => {
      if (e.key === "Escape") { e.preventDefault(); if (submenu) { submenu = false; paint(); } else done(); }
      else if (e.key === "ArrowDown") { e.preventDefault(); active = (active + 1) % Math.max(1, shown.length); paint(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); active = (active + shown.length - 1) % Math.max(1, shown.length); paint(); }
      else if (e.key === "Enter") { e.preventDefault(); shown[active]?.run(); }
      else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "d") { e.preventDefault(); duplicate(); }
    });
    paint();

    document.body.append(root);
    const r = anchor.getBoundingClientRect();
    const w = root.offsetWidth, h = root.offsetHeight;
    root.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
    root.style.top = `${r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
    this.menu = root;
    this.hideTip();
    this.mark({ from: a, to: b, cls: "cm-block-selected" });
    search.focus();
  }
}

/** The handle, the menu, ⌘/ and the "Press / to insert blocks" hint. */
export function blockHandle() {
  const plugin = ViewPlugin.fromClass(BlockUi, { decorations: (v) => v.decorations });
  return [plugin, keymap.of([{ key: "Mod-/", run: (view) => { if (view.state.readOnly) return false; view.plugin(plugin)?.openAtCursor(); return true; } }])];
}
