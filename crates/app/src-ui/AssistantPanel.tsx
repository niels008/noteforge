// The assistant drawer: opens over the right of any page (top-bar button or Cmd/Ctrl+J) and knows what you are looking at.
// It can answer about the open note, task or event, help write text and suggest tasks. It never changes anything by itself:
// drafts and tasks come as buttons. It stays mounted while closed, so the conversation survives closing and reopening.

import { useEffect, useReducer } from "react";
import { AgentChat } from "./components/ask-chat";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { assistantContext, starters } from "./assistant";
import { onNav } from "./nav";
import { subscribe } from "./store";

export function AssistantPanel({ onClose }: { onClose: () => void }) {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    onNav(() => bump());
    const off = subscribe(() => bump());
    const tick = setInterval(bump, 1500); // the open note's title and text are read from the editor, which does not announce itself
    return () => { off(); clearInterval(tick); };
  }, []);
  const ctx = assistantContext();
  return (
    <>
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Icon name="sparkles" className="size-4" />
        <span className="text-sm font-medium">Assistant</span>
        <span className="min-w-0 grow truncate rounded-md bg-muted px-2 py-0.5 text-xs text-muted-foreground" title={ctx.label}>
          {ctx.kind === "page" ? "Page" : ctx.kind[0]!.toUpperCase() + ctx.kind.slice(1)}: {ctx.label}
        </span>
        <Button variant="ghost" size="icon" className="size-7" aria-label="Close assistant" onClick={onClose}><Icon name="x" className="size-4" /></Button>
      </div>
      <div className="min-h-0 grow overflow-y-auto px-3 pt-2">
        <AgentChat compact getFocus={() => assistantContext().focus} starters={starters(ctx)} focusLabel={ctx.label} onOpen={onClose} />
      </div>
    </>
  );
}
