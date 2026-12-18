// "Ask AI" on one meeting or note: a dialog with the chat, answered only from that note. Opened from the note's top bar
// and from the list of meetings. Everything is answered by the language model on this computer.

import { useEffect, useState } from "react";
import { AskChat } from "./components/ask-chat";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "./components/ui/dialog";

type Target = { id: string; title: string; initial?: string };
let open: ((n: Target) => void) | null = null;
/** Opens the chat about one note; with `initial` the first question is asked at once. */
export const openAskAbout = (id: string, title: string, initial?: string): void => open?.({ id, title, initial });

const EXAMPLES = ["Summarize this in three bullet points.", "What did we decide?", "What are the action items, and who owns them?", "Write a short follow-up email."];

export function AskAboutHost() {
  const [note, setNote] = useState<Target | null>(null);
  useEffect(() => { open = setNote; return () => { open = null; }; }, []);
  return (
    <Dialog open={note !== null} onOpenChange={(o) => { if (!o) setNote(null); }}>
      {note && (
        <DialogContent className="h-[80vh] w-[44rem] max-w-[94vw] overflow-y-auto">
          <DialogTitle>Ask AI about “{note.title}”</DialogTitle>
          <DialogDescription>Answered only from this note, on this computer. Nothing is sent anywhere and the chat is not saved.</DialogDescription>
          <AskChat key={note.id + (note.initial ?? "")} noteId={note.id} initial={note.initial} examples={EXAMPLES} placeholder="Ask about this conversation…  (Enter to send)" onOpen={() => setNote(null)} />
        </DialogContent>
      )}
    </Dialog>
  );
}
