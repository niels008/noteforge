import type { TagView } from "../api";
import { call, tagColor } from "../ui";
import { Icon } from "./ui/icon";
import { Combobox } from "./ui/combobox";
import { S } from "../store";
import { tagsOf } from "./task-row";

/** The tags on an item as removable chips, plus a box to add one by name (created if it does not exist yet). */
export function TagEditor({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const tags: TagView[] = tagsOf(ids);
  async function add(name: string) {
    if (!name.trim()) return;
    const id = await call("create_tag", { name });
    if (!ids.includes(id)) onChange([...ids, id]);
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {tags.map((tg) => (
        <span key={tg.id} className="chip tag-chip" style={{ "--c": tg.color || tagColor(tg) } as React.CSSProperties}>
          {tg.name}
          <button type="button" className="x" title={`Remove ${tg.name}`} aria-label={`Remove ${tg.name}`} onClick={() => onChange(ids.filter((x) => x !== tg.id))}><Icon name="x" className="size-3" /></button>
        </span>
      ))}
      <Combobox label="Tag" placeholder="Search or add a tag…" options={S.side.tags.filter((t) => !ids.includes(t.id)).map((t) => t.name)} onPick={(n) => void add(n)} createText={(t) => `Add tag “${t}”`} />
    </div>
  );
}
