import { useState } from "react";
import type { TagView } from "../api";
import { call, tagColor } from "../ui";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";
import { tagsOf } from "./task-row";

/** The tags on an item as removable chips, plus a box to add one by name (created if it does not exist yet). */
export function TagEditor({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const [text, setText] = useState("");
  const tags: TagView[] = tagsOf(ids);
  async function add() {
    const name = text.trim();
    if (!name) return;
    setText("");
    const id = await call("create_tag", { name });
    if (!ids.includes(id)) onChange([...ids, id]);
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((tg) => (
        <span key={tg.id} className="chip tag-chip" style={{ "--c": tg.color || tagColor(tg) } as React.CSSProperties}>
          {tg.name}
          <button type="button" className="ml-1 opacity-60 hover:opacity-100" title={`Remove ${tg.name}`} aria-label={`Remove ${tg.name}`} onClick={() => onChange(ids.filter((x) => x !== tg.id))}><Icon name="x" className="size-3" /></button>
        </span>
      ))}
      <Input className="h-7 w-28 rounded-full border-dashed px-3 py-0 text-xs" placeholder="+ tag" aria-label="Add tag" list="tag-options" value={text}
        onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void add(); } }} />
    </div>
  );
}
