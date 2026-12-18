// A rich text field: the same live-preview Markdown editor the notes use (headings, bold, lists, checkboxes, tables,
// [[links]], #tags, pictures), for a task description. The stored text stays plain Markdown.

import { useEffect, useRef } from "react";
import type { LinkRef } from "../api";
import { createEditor, type NoteEditor } from "../editor";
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
      <div ref={host} className="note-panes" />
    </div>
  );
}
