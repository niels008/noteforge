// The note editor: one view that is both the Markdown source and its preview (like Notion / Obsidian "live preview").
// The note text stays plain Markdown. Syntax marks (#, **, [[ ]] …) are hidden on every line the cursor is not on,
// tables and code blocks turn into rendered blocks until you click into them, and checkboxes, pictures and
// links are interactive. Nothing here changes the stored text except what you type or click.

import { autocompletion, type Completion, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, moveLineDown, moveLineUp } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { indentUnit, syntaxTree } from "@codemirror/language";
import { EditorState, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, drawSelection, dropCursor, EditorView, keymap, ViewPlugin, type ViewUpdate, WidgetType } from "@codemirror/view";
import type { LinkRef } from "./api";
import { blockHandle } from "./blockhandle";
import { focusTableCell, TableWidget } from "./tablewidget";
import { newTable, parseTable, serializeTable, trimTableSource } from "./tables";
import { removeEmbed, findEmbeds, jiraLinkInLine } from "./embeds";
import { continueList, indentLines, toggleLinePrefix, toggleWrap, type TextEdit } from "./editing";
import { render as renderMarkdown } from "./markdown";

/** What the editor needs from the note page around it. */
export interface EditorHooks {
  /** The text changed because of the person typing. */
  changed(): void;
  followLink(target: string): void;
  openTag(name: string): void;
  noteNames(): LinkRef[];
  currentId(): string | null;
  addImages(files: File[], at: number | null): void;
  /** Fills a picture / note embed element (`.embed[data-target]`). */
  hydrate(el: HTMLElement): void;
}

export interface NoteEditor {
  readonly view: EditorView;
  text(): string;
  /** Replaces the whole text (and forgets the undo history: this is a different note). */
  load(text: string, readOnly: boolean): void;
  insert(text: string, at: number | null): void;
  focus(): void;
  /** A toolbar action on the selection: inline marks, a heading / list / checkbox on the touched lines, or moving those lines. */
  format(kind: FormatKind): void;
}

export type FormatKind = "bold" | "italic" | "code" | "heading" | "bullet" | "check" | "up" | "down";

/** The formatting toolbar, shared by the note panel and the task / event descriptions. */
export const FORMAT_TOOLS: { kind: FormatKind; icon: string; label: string }[] = [
  { kind: "heading", icon: "heading", label: "Heading" },
  { kind: "bold", icon: "bold", label: "Bold (⌘B)" },
  { kind: "italic", icon: "italic", label: "Italic (⌘I)" },
  { kind: "code", icon: "code", label: "Code" },
  { kind: "bullet", icon: "list", label: "Bullet list" },
  { kind: "check", icon: "square-check-big", label: "Checklist" },
  { kind: "up", icon: "arrow-up", label: "Move line up (⌥↑)" },
  { kind: "down", icon: "arrow-down", label: "Move line down (⌥↓)" },
];

// ---- helpers -----------------------------------------------------------------------------------

const touches = (state: EditorState, from: number, to: number): boolean => state.selection.ranges.some((r) => r.from <= to && r.to >= from);
const hide = Decoration.replace({});

/** True when every cursor sits at or after `pos` (so a mark that ends there can be hidden while you type after it). */
const markBehind = (state: EditorState, pos: number): boolean => state.selection.ranges.every((r) => r.empty && r.head >= pos);

/** A rendered block (table, code) replaces its source only while the cursor is elsewhere. */
function renderedBlock(state: EditorState, name: string, from: number, to: number, parent: string | undefined): boolean {
  // A table is always the editable grid (never its Markdown) while it is a table we can read; code blocks open when the cursor is in them.
  if (name === "Table" && parent === "Document" && parseTable(trimTableSource(state.sliceDoc(from, to)))) return true;
  return (name === "Table" || name === "FencedCode") && parent === "Document" && !touches(state, from, to);
}

// ---- widgets -----------------------------------------------------------------------------------

class BulletWidget extends WidgetType {
  override eq(): boolean { return true; }
  override toDOM(): HTMLElement { const s = document.createElement("span"); s.className = "cm-bullet"; s.textContent = "•"; return s; }
}

class CheckWidget extends WidgetType {
  constructor(readonly done: boolean) { super(); }
  override eq(o: CheckWidget): boolean { return o.done === this.done; }
  override toDOM(view: EditorView): HTMLElement {
    const box = document.createElement("input");
    box.type = "checkbox"; box.checked = this.done; box.className = "cm-check"; box.setAttribute("aria-label", "Task done");
    box.addEventListener("mousedown", (e) => e.preventDefault()); // keep the editor's selection where it was
    box.addEventListener("click", () => {
      const at = view.posAtDOM(box);
      const cur = view.state.sliceDoc(at, at + 3);
      if (!/^\[[ xX]\]$/.test(cur)) return;
      view.dispatch({ changes: { from: at + 1, to: at + 2, insert: cur[1] === " " ? "x" : " " } });
    });
    return box;
  }
  override ignoreEvent(): boolean { return true; }
}

class RuleWidget extends WidgetType {
  override eq(): boolean { return true; }
  override toDOM(): HTMLElement { const r = document.createElement("hr"); r.className = "cm-rule"; return r; }
}

/** ![[picture.png]] or ![[Other note]] shown in place. */
class EmbedWidget extends WidgetType {
  constructor(readonly target: string, readonly hooks: EditorHooks) { super(); }
  override eq(o: EmbedWidget): boolean { return o.target === this.target; }
  override toDOM(view: EditorView): HTMLElement {
    const el = document.createElement("span");
    el.className = "embed markdown"; el.dataset.target = this.target;
    el.addEventListener("click", (e) => {
      const t = e.target;
      if (!(t instanceof Element) || !t.closest(".embed-remove")) return;
      e.preventDefault();
      const at = view.posAtDOM(el);
      const hits = findEmbeds(view.state.doc.toString());
      const nth = hits.filter((h) => h.target === this.target && h.start < at).length;
      const r = removeEmbed(view.state.doc.toString(), this.target, nth);
      if (r) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: r.value }, selection: { anchor: r.caret } });
    });
    this.hooks.hydrate(el);
    return el;
  }
  override ignoreEvent(): boolean { return true; }
}

/** A line with only a Jira issue address, shown as the issue (key, title, status) until you click into the line. */
class JiraWidget extends WidgetType {
  constructor(readonly url: string, readonly hooks: EditorHooks) { super(); }
  override eq(o: JiraWidget): boolean { return o.url === this.url; }
  override toDOM(): HTMLElement {
    const el = document.createElement("span");
    el.className = "embed jira-embed markdown"; el.dataset.jira = this.url;
    el.textContent = this.url;
    this.hooks.hydrate(el);
    return el;
  }
  override ignoreEvent(): boolean { return false; }
}

/** At the very end (or start) of a note a table has no line after (before) it to click into: this strip adds one when you click it, as in Notion. */
class EdgeWidget extends WidgetType {
  constructor(readonly after: boolean) { super(); }
  override eq(o: EdgeWidget): boolean { return o.after === this.after; }
  override toDOM(view: EditorView): HTMLElement {
    const el = document.createElement("div");
    el.className = "tbl-edge";
    el.title = this.after ? "Click to write below the table" : "Click to write above the table";
    el.setAttribute("role", "button");
    el.setAttribute("aria-label", el.title);
    el.addEventListener("mousedown", (e) => {
      e.preventDefault();
      const at = this.after ? view.state.doc.length : 0;
      // A blank line between: text right under the last row would be read as one more row of the table.
      view.dispatch({ changes: { from: at, insert: "\n\n" }, selection: { anchor: this.after ? at + 2 : 0 }, userEvent: "input", scrollIntoView: true });
      view.focus();
    });
    return el;
  }
  override ignoreEvent(): boolean { return false; }
}

/** A table or code block drawn with the same renderer as the old preview, shown until you click into it. */
class BlockWidget extends WidgetType {
  constructor(readonly source: string, readonly kind: "table" | "code", readonly lang: string) { super(); }
  override eq(o: BlockWidget): boolean { return o.source === this.source && o.kind === this.kind; }
  override toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = this.kind === "table" ? "md-block md-table markdown" : "md-block md-code markdown";
    if (this.kind === "code") {
      const head = document.createElement("div");
      head.className = "md-code-head";
      const label = document.createElement("span");
      label.textContent = this.lang || "text";
      const copy = document.createElement("button");
      copy.type = "button"; copy.className = "md-copy"; copy.textContent = "Copy"; copy.setAttribute("aria-label", "Copy code");
      copy.addEventListener("mousedown", (e) => { e.preventDefault(); e.stopPropagation(); });
      copy.addEventListener("click", (e) => {
        e.stopPropagation();
        const code = this.source.replace(/^[^\n]*\n/, "").replace(/\n?(```+|~~~+)\s*$/, "");
        void navigator.clipboard.writeText(code).then(() => { copy.textContent = "Copied"; setTimeout(() => { copy.textContent = "Copy"; }, 1500); });
      });
      head.append(label, copy);
      const body = document.createElement("div");
      body.innerHTML = renderMarkdown(this.source); // escaped by the renderer
      wrap.append(head, body);
    } else {
      const scroller = document.createElement("div");
      scroller.className = "md-table-scroll";
      scroller.innerHTML = renderMarkdown(this.source);
      wrap.append(scroller);
    }
    // Clicking the block opens its Markdown for editing.
    wrap.addEventListener("mousedown", (e) => {
      if (e.target instanceof Element && e.target.closest("button")) return;
      e.preventDefault();
      const at = view.posAtDOM(wrap);
      view.dispatch({ selection: { anchor: at }, scrollIntoView: true });
      view.focus();
    });
    return wrap;
  }
  override ignoreEvent(): boolean { return true; }
}

// ---- rendered blocks (need a state field: block widgets cannot come from a view plugin) --------------

function blockDecorations(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  syntaxTree(state).iterate({ enter: (n) => {
    const parent = n.node.parent?.name;
    if (!renderedBlock(state, n.name, n.from, n.to, parent)) return;
    const grid0 = n.name === "Table" && parseTable(trimTableSource(state.sliceDoc(n.from, n.to))) !== null;
    // The grid covers the table's own lines; text typed right under it is not a row (see trimTableSource).
    const end = grid0 ? n.from + trimTableSource(state.sliceDoc(n.from, n.to)).length : n.to;
    const source = state.sliceDoc(n.from, end);
    const lang = n.name === "FencedCode" ? (/^\s*(?:```+|~~~+)\s*([\w+#-]*)/.exec(source)?.[1] ?? "") : "";
    const grid = grid0;
    out.push(Decoration.replace({ widget: grid ? new TableWidget(source, !state.readOnly) : new BlockWidget(source, n.name === "Table" ? "table" : "code", lang), block: true }).range(n.from, end));
    if (grid && !state.readOnly) {
      if (end >= state.doc.length) out.push(Decoration.widget({ widget: new EdgeWidget(true), side: 1, block: true }).range(state.doc.length));
      if (n.from === 0) out.push(Decoration.widget({ widget: new EdgeWidget(false), side: -1, block: true }).range(0));
    }
    return false;
  } });
  return Decoration.set(out, true);
}

const blocks = StateField.define<DecorationSet>({
  create: blockDecorations,
  update: (value, tr) => (tr.docChanged || tr.selection || syntaxTree(tr.state) !== syntaxTree(tr.startState) ? blockDecorations(tr.state) : value),
  provide: (f) => EditorView.decorations.from(f),
});

// ---- live preview: hides Markdown marks away from the cursor and styles the text ----------------------

const WIKI = /(!?)\[\[([^\]\n|#]+?)(#[^\]\n|]*)?(?:\|([^\]\n]*))?\]\]/g;
const TAG = /(^|[\s(])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;

function livePreview(hooks: EditorHooks): Extension {
  return ViewPlugin.fromClass(class {
    decorations: DecorationSet;
    constructor(view: EditorView) { this.decorations = this.build(view); }
    update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged || u.selectionSet || syntaxTree(u.state) !== syntaxTree(u.startState)) this.decorations = this.build(u.view); }

    build(view: EditorView): DecorationSet {
      const { state } = view;
      const out: Range<Decoration>[] = [];
      const code: [number, number][] = []; // code spans, where [[ ]] and #tags are plain text
      const lineOf = (pos: number) => state.doc.lineAt(pos);
      const lineActive = (pos: number) => { const l = lineOf(pos); return touches(state, l.from, l.to); };
      const line = (pos: number, cls: string, attrs?: Record<string, string>) => out.push(Decoration.line({ class: cls, attributes: attrs }).range(lineOf(pos).from));

      for (const { from, to } of view.visibleRanges) {
        let tableEnd: number | null = null;
        syntaxTree(state).iterate({ from, to, enter: (n) => {
          const name = n.name, parent = n.node.parent?.name;
          if (renderedBlock(state, name, n.from, n.to, parent)) {
            // Drawn as a widget. Text typed right under a table belongs to the table node for Markdown, but is a normal line here: style it.
            if (name === "Table") { tableEnd = n.from + trimTableSource(state.sliceDoc(n.from, n.to)).length; return tableEnd < n.to; }
            return false;
          }
          if (tableEnd !== null && n.from < tableEnd) return false; // inside the grid
          const heading = /^ATXHeading([1-6])$/.exec(name);
          if (heading) line(n.from, "cm-h cm-h" + heading[1]);
          else if (name === "HeaderMark") {
            // As in Notion: once you have typed "# " the line is a heading and the marks go away; the cursor only sees them when it is in front of them.
            const next = state.sliceDoc(n.to, n.to + 1) === " " ? n.to + 1 : n.to;
            if (!lineActive(n.from) || markBehind(state, next)) out.push(hide.range(n.from, next));
          } else if (name === "StrongEmphasis") out.push(Decoration.mark({ class: "cm-strong" }).range(n.from, n.to));
          else if (name === "Emphasis") out.push(Decoration.mark({ class: "cm-em" }).range(n.from, n.to));
          else if (name === "Strikethrough") out.push(Decoration.mark({ class: "cm-strike" }).range(n.from, n.to));
          else if (name === "InlineCode") { code.push([n.from, n.to]); out.push(Decoration.mark({ class: "cm-code" }).range(n.from, n.to)); }
          else if (name === "EmphasisMark" || name === "StrikethroughMark" || name === "CodeMark") {
            const owner = n.node.parent;
            if (owner && owner.name !== "FencedCode" && !touches(state, owner.from, owner.to)) out.push(hide.range(n.from, n.to));
          } else if (name === "Link") {
            out.push(Decoration.mark({ class: "cm-link" }).range(n.from, n.to));
          } else if (name === "LinkMark" || name === "URL") {
            const owner = n.node.parent;
            if (owner?.name === "Link" && !touches(state, owner.from, owner.to)) out.push(hide.range(n.from, n.to));
          } else if (name === "Blockquote") {
            for (let p = n.from; p <= n.to;) { const l = lineOf(p); line(l.from, "cm-quote"); p = l.to + 1; }
          } else if (name === "QuoteMark") {
            const next = state.sliceDoc(n.to, n.to + 1) === " " ? n.to + 1 : n.to;
            if (!lineActive(n.from) || markBehind(state, next)) out.push(hide.range(n.from, next));
          } else if (name === "Table") {
            for (let p = n.from; p <= n.to;) { const l = lineOf(p); line(l.from, "cm-tablesrc"); p = l.to + 1; }
          } else if (name === "FencedCode" || name === "CodeBlock") {
            code.push([n.from, n.to]);
            for (let p = n.from; p <= n.to;) { const l = lineOf(p); line(l.from, "cm-codeblock"); p = l.to + 1; }
          } else if (name === "HorizontalRule") {
            if (!lineActive(n.from)) out.push(Decoration.replace({ widget: new RuleWidget() }).range(n.from, n.to));
          } else if (name === "ListMark") {
            const item = n.node.parent;
            const isTask = item?.getChild("Task") != null;
            const text = state.sliceDoc(n.from, n.to);
            if (/^[-*+]$/.test(text) && !lineActive(n.from)) {
              const next = state.sliceDoc(n.to, n.to + 1) === " " ? n.to + 1 : n.to;
              out.push(isTask ? hide.range(n.from, next) : Decoration.replace({ widget: new BulletWidget() }).range(n.from, n.to));
            } else if (!/^[-*+]$/.test(text)) out.push(Decoration.mark({ class: "cm-ordered" }).range(n.from, n.to));
          } else if (name === "TaskMarker") {
            const done = /x/i.test(state.sliceDoc(n.from, n.to));
            out.push(Decoration.replace({ widget: new CheckWidget(done) }).range(n.from, n.to));
            if (done) line(n.from, "cm-task-done");
          }
        } });

        // Wikilinks, embeds and #tags are not part of Markdown proper: find them by pattern, outside code.
        for (let p = from; p <= to;) {
          const l = lineOf(p);
          const inCode = (a: number) => code.some(([s, e]) => a >= s && a < e);
          if (l.text.includes("atlassian.net/browse/") && !inCode(l.from)) {
            const j = jiraLinkInLine(l.text);
            if (j && !touches(state, l.from, l.to)) { out.push(Decoration.replace({ widget: new JiraWidget(j.url, hooks) }).range(l.from + j.from, l.from + j.to)); p = l.to + 1; continue; }
          }
          if (l.text.includes("[[") || l.text.includes("#")) {
            for (const m of l.text.matchAll(WIKI)) {
              const a = l.from + (m.index ?? 0), b = a + m[0].length;
              if (inCode(a)) continue;
              const target = (m[2] ?? "").trim();
              if (m[1] === "!") {
                if (!touches(state, a, b)) out.push(Decoration.replace({ widget: new EmbedWidget(target, hooks) }).range(a, b));
                continue;
              }
              out.push(Decoration.mark({ class: "cm-wikilink", attributes: { "data-target": target } }).range(a, b));
              if (!touches(state, a, b)) {
                const alias = m[4];
                if (alias !== undefined) { out.push(hide.range(a, a + 2 + (m[2] ?? "").length + (m[3] ?? "").length + 1)); out.push(hide.range(b - 2, b)); }
                else { out.push(hide.range(a, a + 2)); out.push(hide.range(b - 2, b)); }
              }
            }
            for (const m of l.text.matchAll(TAG)) {
              const a = l.from + (m.index ?? 0) + (m[1] ?? "").length, b = a + 1 + (m[2] ?? "").length;
              if (inCode(a) || /^#{1,6}$/.test(l.text.slice(0, b - l.from))) continue;
              out.push(Decoration.mark({ class: "cm-hashtag", attributes: { "data-tag": m[2] ?? "" } }).range(a, b));
            }
          }
          p = l.to + 1;
        }
      }
      return Decoration.set(out, true);
    }
  }, { decorations: (v) => v.decorations });
}

// ---- keys, images, [[ completion ---------------------------------------------------------------------

/** Applies a helper from ./editing, changing only the part of the text that differs. */
function applyEdit(view: EditorView, r: TextEdit | null): boolean {
  if (!r) return false;
  const old = view.state.doc.toString();
  let a = 0;
  while (a < old.length && a < r.value.length && old[a] === r.value[a]) a++;
  let b = 0;
  while (b < old.length - a && b < r.value.length - a && old[old.length - 1 - b] === r.value[r.value.length - 1 - b]) b++;
  view.dispatch({ changes: { from: a, to: old.length - b, insert: r.value.slice(a, r.value.length - b) }, selection: { anchor: r.start, head: r.end }, userEvent: "input" });
  return true;
}

const imageFiles = (data: DataTransfer | null | undefined): File[] => [...(data?.files ?? [])].filter((f) => /^image\/(png|jpeg|gif|webp)$/.test(f.type));

// The "/" menu (as in Notion): type / and pick a block. `text` replaces the "/word"; the caret goes `caret` characters in from its start.
const BLOCKS: { label: string; detail: string; text: string; caret?: number; table?: boolean }[] = [
  { label: "Heading 1", detail: "#", text: "# " },
  { label: "Heading 2", detail: "##", text: "## " },
  { label: "Heading 3", detail: "###", text: "### " },
  { label: "Bulleted list", detail: "-", text: "- " },
  { label: "Numbered list", detail: "1.", text: "1. " },
  { label: "To-do list", detail: "[ ]", text: "- [ ] " },
  { label: "Quote", detail: ">", text: "> " },
  { label: "Code block", detail: "```", text: "```\n\n```", caret: 4 },
  { label: "Table", detail: "|", text: serializeTable(newTable(3, 3)), table: true },
  { label: "Divider", detail: "---", text: "---\n" },
];

function slashMenu(ctx: CompletionContext) {
  const m = ctx.matchBefore(/\/[A-Za-z0-9 ]*$/);
  if (!m) return null;
  const before = m.from === 0 ? "\n" : ctx.state.sliceDoc(m.from - 1, m.from);
  if (!/\s/.test(before)) return null; // "and/or" and URLs are not commands
  const typed = m.text.slice(1).toLowerCase();
  const options: Completion[] = BLOCKS.filter((b) => b.label.toLowerCase().includes(typed)).map((b) => ({
    label: b.label,
    detail: b.detail,
    apply: (view: EditorView, _c: Completion, from: number, to: number) => {
      if (b.table) {
        // A table starts on its own line (after a blank line) and leaves a line below it to keep writing on; the caret lands in its first cell.
        const line = view.state.doc.lineAt(from);
        const lead = from > line.from && view.state.sliceDoc(line.from, from).trim() ? "\n\n" : line.number > 1 && view.state.doc.line(line.number - 1).text.trim() ? "\n" : "";
        focusTableCell(0, 0);
        const rest = view.state.sliceDoc(to, view.state.doc.lineAt(to).to).trim(); // text after it on the same line would otherwise become a table row
        view.dispatch({ changes: { from, to, insert: lead + b.text + (rest ? "\n\n" : "\n") }, userEvent: "input.complete" });
        return;
      }
      view.dispatch({ changes: { from, to, insert: b.text }, selection: { anchor: from + (b.caret ?? b.text.length) }, userEvent: "input.complete" });
    },
  }));
  return options.length ? { from: m.from, options, filter: false } : null;
}

function noteLinks(hooks: EditorHooks) {
  return autocompletion({
    icons: false,
    override: [slashMenu, (ctx: CompletionContext) => {
      const m = ctx.matchBefore(/\[\[[^\]\n|#]*$/);
      if (!m) return null;
      const typed = m.text.slice(2).toLowerCase();
      const options: Completion[] = hooks.noteNames()
        .filter((n) => n.id !== hooks.currentId() && n.title.toLowerCase().includes(typed)).slice(0, 8)
        .map((n) => ({
          label: n.title,
          apply: (view: EditorView, _c: Completion, from: number, to: number) => {
            const closing = view.state.sliceDoc(to, to + 2) === "]]" ? 2 : 0; // do not double the closing brackets
            const text = "[[" + n.title + "]]";
            view.dispatch({ changes: { from, to: to + closing, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.complete" });
          },
        }));
      return options.length ? { from: m.from, options, filter: false } : null;
    }],
  });
}

export function createEditor(parent: HTMLElement, hooks: EditorHooks): NoteEditor {
  const compact = defaultKeymap.filter((b) => !["Mod-[", "Mod-]", "Mod-l", "Mod-i"].includes(b.key ?? ""));
  const extensions = (readOnly: boolean): Extension[] => [
    history(), drawSelection(), dropCursor(), EditorView.lineWrapping,
    indentUnit.of("  "),
    markdown({ base: markdownLanguage }),
    blocks, livePreview(hooks), noteLinks(hooks), ...(readOnly ? [] : [blockHandle()]),
    keymap.of([
      // Backspace right after a hidden "# " or "> " turns the line back into plain text, like Notion.
      { key: "Backspace", run: (v) => {
        const s = v.state.selection.main;
        if (!s.empty) return false;
        const line = v.state.doc.lineAt(s.head);
        const m = /^(#{1,6} |> ?)/.exec(line.text);
        if (!m || s.head !== line.from + m[0].length) return false;
        v.dispatch({ changes: { from: line.from, to: s.head }, userEvent: "delete.backward" });
        return true;
      } },
      { key: "Enter", run: (v) => { const s = v.state.selection.main; return s.empty && applyEdit(v, continueList(v.state.doc.toString(), s.from)); } },
      { key: "Tab", run: (v) => { const s = v.state.selection.main; return applyEdit(v, indentLines(v.state.doc.toString(), s.from, s.to, false)); }, shift: (v) => { const s = v.state.selection.main; return applyEdit(v, indentLines(v.state.doc.toString(), s.from, s.to, true)); } },
      { key: "Mod-b", run: (v) => { const s = v.state.selection.main; return applyEdit(v, toggleWrap(v.state.doc.toString(), s.from, s.to, "**")); } },
      { key: "Mod-i", run: (v) => { const s = v.state.selection.main; return applyEdit(v, toggleWrap(v.state.doc.toString(), s.from, s.to, "*")); } },
      ...compact, ...historyKeymap,
    ]),
    EditorView.contentAttributes.of({ spellcheck: "true", "aria-label": "Note body", "aria-multiline": "true" }),
    EditorState.readOnly.of(readOnly), EditorView.editable.of(!readOnly),
    EditorView.updateListener.of((u) => { if (u.docChanged) hooks.changed(); }),
    EditorView.domEventHandlers({
      mousedown: (e) => {
        const t = e.target;
        if (!(t instanceof Element)) return false;
        const link = t.closest<HTMLElement>(".cm-wikilink");
        if (link?.dataset.target && !e.shiftKey) { e.preventDefault(); hooks.followLink(link.dataset.target); return true; }
        const tag = t.closest<HTMLElement>(".cm-hashtag");
        if (tag?.dataset.tag) { e.preventDefault(); hooks.openTag(tag.dataset.tag); return true; }
        return false;
      },
      paste: (e) => { const files = imageFiles(e.clipboardData); if (!files.length) return false; e.preventDefault(); hooks.addImages(files, null); return true; },
      dragover: (e) => { if (!e.dataTransfer?.types.includes("Files")) return false; e.preventDefault(); return true; },
      drop: (e, view) => {
        const files = imageFiles(e.dataTransfer);
        if (!files.length) return false;
        e.preventDefault();
        hooks.addImages(files, view.posAtCoords({ x: e.clientX, y: e.clientY }) ?? null);
        return true;
      },
    }),
  ];
  const view = new EditorView({ parent, state: EditorState.create({ doc: "", extensions: extensions(false) }) });
  return {
    view,
    text: () => view.state.doc.toString(),
    load: (text, readOnly) => view.setState(EditorState.create({ doc: text, extensions: extensions(readOnly) })),
    insert: (text, at) => {
      const s = view.state.selection.main;
      const from = at ?? s.from, to = at ?? s.to;
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: "input.paste" });
    },
    focus: () => view.focus(),
    format: (kind) => {
      const s = view.state.selection.main;
      const doc = view.state.doc.toString();
      view.focus();
      if (kind === "up") moveLineUp(view);
      else if (kind === "down") moveLineDown(view);
      else if (kind === "bold") applyEdit(view, toggleWrap(doc, s.from, s.to, "**"));
      else if (kind === "italic") applyEdit(view, toggleWrap(doc, s.from, s.to, "*"));
      else if (kind === "code") applyEdit(view, toggleWrap(doc, s.from, s.to, "`"));
      else applyEdit(view, toggleLinePrefix(doc, s.from, s.to, kind === "heading" ? "## " : kind === "bullet" ? "- " : "- [ ] "));
    },
  };
}
