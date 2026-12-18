// Example tasks, events and linked notes so Today, Upcoming, Calendar and Tasks have something to show. They are
// dated relative to today and all carry the "sample" tag, so removing them is exact and never touches
// anything the user made. Nothing here is real or personal data.

import { addDays } from "./dates";
import { EVENTS, SAMPLE_TAG, TASKS } from "./exampledata";
import { call } from "./ui";

export async function removeExamples(): Promise<number> {
  let removed = await call("remove_sample_notes"); // to the trash, never deleted for good
  const tags = await call("sidebar").then((s) => s.tags);
  const tag = tags.find((t) => t.name.toLowerCase() === SAMPLE_TAG);
  if (!tag) return removed;
  for (const t of await call("list_tasks")) {
    if (t.tags.includes(tag.id) && !t.parent) { await call("delete_task", { id: t.id }); removed++; } // sub-tasks go with their parent
  }
  for (const e of await call("list_events")) {
    if (e.tags.includes(tag.id)) { await call("delete_event", { id: e.id }); removed++; }
  }
  await call("delete_tag", { id: tag.id });
  return removed;
}

// Replaces any earlier examples, so the dates are always fresh relative to `today` ("YYYY-MM-DD").
export async function addExamples(today: string): Promise<number> {
  await removeExamples();
  const tag = await call("create_tag", { name: SAMPLE_TAG });
  let added = await call("add_sample_notes"); // linked notes that show how linking works
  for (const [title, offset, time, priority, status, notes, subs] of TASKS) {
    const due = offset === null ? null : addDays(today, offset);
    const id = await call("create_task", { input: { title, notes, status, priority, due, time: due ? time : null, parent: null, book: null, tags: [tag] } });
    added++;
    for (const sub of subs) {
      await call("create_task", { input: { title: sub, notes: "", status: "todo", priority: 0, due, time: null, parent: id, book: null, tags: [tag] } });
      added++;
    }
  }
  for (const [title, offset, start, end, notes] of EVENTS) {
    await call("create_event", { input: { title, notes, date: addDays(today, offset), start, end, book: null, tags: [tag], done: false } });
    added++;
  }
  return added;
}

export async function hasExamples(): Promise<boolean> {
  const tags = await call("sidebar").then((s) => s.tags);
  return tags.some((t) => t.name.toLowerCase() === SAMPLE_TAG);
}
