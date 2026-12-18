// Ask: talk to your notes. The question and the matching passages of your notes go to the language model on
// this computer (the one that writes meeting summaries); nothing leaves it, and the chat is not saved.

import { PageHeader } from "./components/ui/page-header";
import { AskChat } from "./components/ask-chat";

const EXAMPLES = ["What did we decide in the last meeting?", "What are my open action items?", "Summarize what I wrote about the payroll migration."];

export function AskPage() {
  return (
    <>
      <PageHeader title="Ask" sub="Talk to your notes. Answered on this computer unless you turned on Claude in Settings; the chat is not saved." />
      <AskChat examples={EXAMPLES} placeholder="Ask about your notes…  (Enter to send, Shift+Enter for a new line)" />
    </>
  );
}
