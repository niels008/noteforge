// Saving an event. (The event detail panel is in RailPanels.tsx.)

import { reload } from "./store";
import type { EventInput, EventView } from "./api";
import { call } from "./ui";

const inputFrom = (e: EventView, over: Partial<EventInput> = {}): EventInput => ({ title: e.title, notes: e.notes, date: e.date, start: e.start, end: e.end, book: e.book, tags: e.tags, done: e.done, ...over });

export async function saveEvent(e: EventView, patch: Partial<EventInput>, from = ""): Promise<void> {
  await call("update_event", { id: e.id, input: inputFrom(e, patch) });
  await reload(from);
}
