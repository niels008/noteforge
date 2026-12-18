// The "Ask anything" bar at the bottom of a note, like Granola's: one rounded field with a quick prompt inside it.
// Asking opens a chat panel above the bar, answered only from this note by the language model on this computer
// (nothing leaves it, the chat is not saved).

import { useState } from "react";
import { AskChat } from "./ask-chat";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

const QUICK = "Write a follow-up email";

export function AskBar({ noteId }: { noteId: string }) {
  const [first, setFirst] = useState<string | null>(null); // the question that opened the chat
  const [text, setText] = useState("");
  const open = first !== null;
  const ask = (q: string) => { if (q.trim()) { setFirst(q.trim()); setText(""); } };
  return (
    <div className="relative flex flex-col items-center gap-1.5 pt-2">
      {open && (
        <div className="absolute right-0 bottom-full left-0 z-10 mb-1 flex max-h-[60vh] flex-col overflow-hidden rounded-2xl border border-border bg-background shadow-lg" role="region" aria-label="Ask AI about this note">
          <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-sm font-medium">
            <Icon name="sparkles" className="size-4" />Ask AI about this note
            <span className="grow" />
            <Button variant="ghost" size="icon" className="size-7" aria-label="Close chat" onClick={() => setFirst(null)}><Icon name="x" className="size-4" /></Button>
          </div>
          <div className="overflow-y-auto p-3"><AskChat key={noteId + first} noteId={noteId} examples={[]} initial={first} placeholder="Ask a follow-up…  (Enter to send)" /></div>
        </div>
      )}
      {!open && (
        <form className="flex h-12 w-full items-center gap-2 rounded-full border border-border bg-muted/60 pr-1.5 pl-4 shadow-xs focus-within:outline-2 focus-within:outline-ring" onSubmit={(e) => { e.preventDefault(); ask(text); }}>
          <input aria-label="Ask anything about this note" className="h-full min-w-0 grow border-0 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground focus-visible:!outline-0" placeholder="Ask anything" maxLength={2000} value={text} onChange={(e) => setText(e.target.value)} />
          {text.trim()
            ? <Button variant="default" type="submit" size="sm" className="rounded-full">Ask</Button>
            : <Button type="button" size="sm" className="rounded-full bg-background font-normal" onClick={() => ask(QUICK)}><Icon name="slash" className="size-3.5" />Write follow up email</Button>}
        </form>
      )}
      <p className="text-center text-xs text-muted-foreground">Noteforge uses AI and can make mistakes.</p>
    </div>
  );
}
