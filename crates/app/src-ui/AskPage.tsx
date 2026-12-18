// Ask: talk to your notes, laid out like an assistant: a greeting and starter cards, then the conversation with one composer at the
// bottom. The question and the matching passages go to the language model on this computer (or to Claude if you turned that on in
// Settings); the chat is not saved.

import { AgentChat } from "./components/ask-chat";

export function AskPage() {
  return <AgentChat />;
}
