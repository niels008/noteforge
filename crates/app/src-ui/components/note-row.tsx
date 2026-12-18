import type { NoteSummary } from "../api";
import { openItem } from "../nav";
import { S } from "../store";
import { Badge, TagBadge } from "./ui/badge";
import { Icon } from "./ui/icon";
import { tagsOf } from "./task-row";
import { Button } from "./ui/button";
import { purgeNoteById, restoreNoteById } from "../notes";

function ago(ms: number): string {
  const m = Math.round((Date.now() - ms) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.round(m / 60)} h ago`;
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

// First line of a note for the table: drop leading Markdown markers like "## " or "- [ ] ".
const plain = (s: string) => s.replace(/^(#{1,6}\s+|[-*]\s+(\[[ xX]\]\s+)?|>\s*)/, "");

export function NoteRow({ n, trashed = false }: { n: NoteSummary; trashed?: boolean }) {
  const book = n.book ? S.bookById.get(n.book) : null;
  return (
    <div className="item note" tabIndex={0} role="button" data-id={n.id} onClick={() => openItem("note", n.id)}
      onKeyDown={(e) => { if (e.key === "Enter" && e.target === e.currentTarget) openItem("note", n.id); }}>
      <span className="note-ico"><Icon name={n.pinned ? "star" : "file-text"} className={n.pinned ? "filled" : ""} /></span>
      <div className="body">
        <div className="title">{n.title || "Untitled"}</div>
        {n.preview && <div className="preview-line">{plain(n.preview)}</div>}
        <div className="meta">
          <span className="muted">{ago(n.updated_ms)}</span>
          {book && <Badge><Icon name="folder" />{book.name}</Badge>}
          {tagsOf(n.tags).slice(0, 3).map((t) => <TagBadge key={t.id} tag={t} />)}
        </div>
      </div>
      {trashed && (
        <div className="ml-auto flex flex-none items-center gap-1.5" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
          <Button size="sm" onClick={() => void restoreNoteById(n.id)}><Icon name="undo-2" /> Restore</Button>
          <Button size="sm" variant="ghost" title="Delete forever" aria-label={`Delete “${n.title || "Untitled"}” forever`} onClick={() => void purgeNoteById(n.id, n.title)}><Icon name="trash-2" /></Button>
        </div>
      )}
    </div>
  );
}
