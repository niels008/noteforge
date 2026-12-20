// The "Ask anything" bar at the bottom of a note: one rounded field with a quick prompt inside it.
// Asking opens a chat panel above the bar, answered only from this note by the language model on this computer
// (nothing leaves it, the chat is not saved).

import { useState } from "react";
import { AskChat } from "./ask-chat";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";
import { Composer } from "./composer";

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
        <div className="w-full">
          <Composer label="Ask anything about this note" placeholder="Ask anything" value={text} onChange={setText} onSend={() => ask(text)}>
            {!text.trim() && <Button type="button" size="sm" className="mb-0.5 rounded-full bg-background font-normal" onClick={() => ask(QUICK)}><Icon name="slash" className="size-3.5" />Write follow up email</Button>}
          </Composer>
        </div>
      )}
      <p className="text-center text-xs text-muted-foreground">Noteforge uses AI and can make mistakes.</p>
    </div>
  );
}
