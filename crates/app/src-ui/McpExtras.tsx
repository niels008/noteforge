// Settings > AI assistants: limit what an assistant can reach to some folders, and see what it did lately.
import { useEffect, useState } from "react";
import type { McpStatus } from "./api";
import type { AuditLine } from "./bindings/AuditLine";
import { auditText } from "./mcpAudit";
import { call, toast } from "./ui";
import { S } from "./store";
import { Checkbox } from "./components/ui/checkbox";
import { Button } from "./components/ui/button";

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function McpFolders({ st, onChange }: { st: McpStatus; onChange: (s: McpStatus) => void }) {
  const books = S.side.books;
  const depth = (id: string | null, n = 0): number => { const b = books.find((x) => x.id === id); return b?.parent ? depth(b.parent, n + 1) : n; };
  const order = (parent: string | null): typeof books => books.filter((b) => (books.some((p) => p.id === b.parent) ? b.parent : null) === parent).flatMap((b) => [b, ...order(b.id)]);
  const set = async (id: string, on: boolean) => {
    const folders = on ? [...st.folders, id] : st.folders.filter((x) => x !== id);
    try { onChange(await call("mcp_set_folders", { folders })); } catch (e) { toast(errText(e), true); }
  };
  return (
    <fieldset className="m-0 flex flex-col gap-2 rounded-lg border border-border p-4 text-sm">
      <legend className="px-1 font-medium">Limit the assistant to some folders</legend>
      <p className="m-0 text-muted-foreground">
        {st.folders.length === 0
          ? "Nothing ticked: the assistant can reach everything. Tick folders to give it only those (and the folders inside them)."
          : "The assistant sees and changes only what is in the ticked folders and their tasks and events. It gets no trash, Jira issues, briefing or product ideas, because those span all your notes. New notes and tasks it makes go into the first ticked folder."}
      </p>
      {order(null).map((b) => (
        <label key={b.id} className="flex items-center gap-2" style={{ paddingLeft: depth(b.id) * 18 }}>
          <Checkbox aria-label={`Let the assistant use ${b.name}`} checked={st.folders.includes(b.id)} onCheckedChange={(on) => void set(b.id, on)} />{b.name}
        </label>
      ))}
      {books.length === 0 && <p className="m-0 text-muted-foreground">You have no folders yet.</p>}
    </fieldset>
  );
}

export function McpActivity() {
  const [rows, setRows] = useState<AuditLine[] | null>(null);
  const load = () => call("mcp_audit", { limit: 25 }).then(setRows).catch((e) => toast(errText(e), true));
  useEffect(() => { void load(); }, []);
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-border p-4 text-sm">
      <div className="flex items-center justify-between gap-2"><span className="font-medium">What assistants did lately</span><Button onClick={() => void load()}>Refresh</Button></div>
      {rows && rows.length === 0 && <p className="m-0 text-muted-foreground">Nothing yet.</p>}
      {rows?.map((a, i) => (
        <div key={i} className="flex gap-3">
          <span className="w-32 shrink-0 text-muted-foreground">{new Date(a.ts_ms).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
          <span className={a.ok ? "" : "text-destructive"}>{auditText(a)}</span>
        </div>
      ))}
      <p className="m-0 text-muted-foreground">Only tool names, ids and counts are logged, never note text. The log stays on this computer.</p>
    </div>
  );
}
