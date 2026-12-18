// A rich text field: the same live-preview Markdown editor the notes use (headings, bold, lists, checkboxes, tables,
// [[links]], #tags, pictures), for a task description. The stored text stays plain Markdown.

import { useEffect, useRef } from "react";
import type { LinkRef } from "../api";
import { createEditor, type FormatKind, type NoteEditor } from "../editor";
import { Icon } from "./ui/icon";
import { richTextHooks } from "../notes";
import { cn } from "./ui/cn";

interface Props {
  value: string;
  onChange(next: string): void;
  onBlur?(): void;
  noteNames: LinkRef[];
  placeholder?: string;
  label: string;
  className?: string;
}

const TOOLS: { kind: FormatKind; icon: string; label: string }[] = [
  { kind: "heading", icon: "heading", label: "Heading" },
  { kind: "bold", icon: "bold", label: "Bold (⌘B)" },
  { kind: "italic", icon: "italic", label: "Italic (⌘I)" },
  { kind: "code", icon: "code", label: "Code" },
  { kind: "bullet", icon: "list", label: "Bullet list" },
  { kind: "check", icon: "square-check-big", label: "Checklist" },
  { kind: "up", icon: "arrow-up", label: "Move line up (⌥↑)" },
  { kind: "down", icon: "arrow-down", label: "Move line down (⌥↓)" },
];

export function RichText({ value, onChange, onBlur, noteNames, placeholder, label, className }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<NoteEditor | null>(null);
  // The editor is built once; the callbacks it holds always read the latest props.
  const latest = useRef({ onChange, onBlur, noteNames });
  latest.current = { onChange, onBlur, noteNames };

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const ed = createEditor(el, richTextHooks(() => editor.current, () => latest.current.onChange(ed.text()), () => latest.current.noteNames));
    editor.current = ed;
    ed.load(value, false);
    ed.view.contentDOM.setAttribute("aria-label", label);
    const blur = () => latest.current.onBlur?.();
    ed.view.contentDOM.addEventListener("blur", blur);
    return () => { ed.view.contentDOM.removeEventListener("blur", blur); ed.view.destroy(); editor.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A different task was opened or the text changed elsewhere: show it, unless it is what the editor already holds.
  useEffect(() => {
    const ed = editor.current;
    if (ed && ed.text() !== value) { ed.load(value, false); ed.view.contentDOM.setAttribute("aria-label", label); }
  }, [value, label]);

  return (
    <div className={cn("rich-text min-h-32 rounded-md border border-input bg-transparent px-3 py-2 focus-within:ring-2 focus-within:ring-ring/50", className)} title={placeholder}>
      <div className="mb-1 flex flex-wrap gap-0.5 border-b border-border pb-1" role="toolbar" aria-label={`${label} formatting`}>
        {TOOLS.map((t) => (
          <button key={t.kind} type="button" title={t.label} aria-label={t.label} className="inline-flex size-7 items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
            onMouseDown={(e) => e.preventDefault()} onClick={() => editor.current?.format(t.kind)}><Icon name={t.icon} className="size-4" /></button>
        ))}
      </div>
      <div ref={host} className="note-panes" />
    </div>
  );
}
