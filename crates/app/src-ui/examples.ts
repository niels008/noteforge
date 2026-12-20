// Example tasks, events and linked notes so Today, Upcoming, Calendar and Tasks have something to show. They are
// dated relative to today and all carry the "sample" tag, so removing them is exact and never touches
// anything the user made. Nothing here is real or personal data.

import { addDays } from "./dates";
import { EVENTS, SAMPLE_TAG, TASKS } from "./exampledata";
import { PAYSLIP_SAMPLE, ROTA_SAMPLES, sampleBody, type Sample } from "./samples";
import { CUSTOMER, SEGMENT } from "./research";
import { S, reload } from "./store";
import { call } from "./ui";

export async function removeExamples(): Promise<number> {
  let removed = await call("remove_sample_notes"); // to the trash, never deleted for good
  removed += await removeExampleProducts();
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

// ---- example products -----------------------------------------------------------------------------------
// Two made-up products with their notebooks (Products/<name>, a Meetings folder inside), an overview note, calls, a task and customer tags,
// so it is easy to see how products, folders and customers fit together. Recognised by "Example product." at the start of their description.

const MARK = "Example product.";
const tagValue = (s: string) => s.trim().split(/\s+/).join("-");

const EXAMPLE_PRODUCTS: { name: string; about: string; overview: string; calls: () => Sample[]; task: string }[] = [
  { name: "Payslip portal", about: `${MARK} HR admins publish payslips to employees, and employees read them on any device.`, calls: () => [PAYSLIP_SAMPLE],
    overview: "# Payslip portal\n\nMade-up example product. Notes, calls and tasks for this product live in this notebook and carry its tag.\n\n- Calls are in the **Meetings** folder.\n- Switch products with the chip in the top bar; **All products** shows everything.\n", task: "Write up bulk upload and audit trail for the roadmap review" },
  { name: "Rota planner", about: `${MARK} Managers plan shifts and staff swap them from their phone.`, calls: ROTA_SAMPLES,
    overview: "# Rota planner\n\nMade-up example product. Everything about it is in this notebook; its Meetings folder holds the customer calls.\n", task: "Ask Harbor Logistics for a sample of their Excel schedule" },
];

/** Adds the example products (once each) and puts the product context back as it was. Returns how many were added. */
export async function addExampleProducts(): Promise<number> {
  const before = S.products.active;
  const sample = await call("create_tag", { name: SAMPLE_TAG });
  let added = 0;
  for (const ex of EXAMPLE_PRODUCTS) {
    if (S.products.products.some((p) => p.name.toLowerCase() === ex.name.toLowerCase())) continue;
    const st = await call("products_create", { name: ex.name, about: ex.about, book: null });
    const p = st.products.find((x) => x.name === ex.name);
    if (!p?.book || !p.tag) continue;
    const meetings = await call("create_book", { name: "Meetings", parent: p.book });
    const note = async (book: string, title: string, body: string, tags: string[]) => {
      const n = await call("create_note", { book, tag: null, status: null });
      const id = await call("update_note", { id: n.id, title, body, pinned: false });
      await call("set_note_tags", { id, tags: [sample, p.tag!, ...tags] });
    };
    await note(p.book, `${ex.name} overview`, ex.overview, []);
    for (const s of ex.calls()) {
      const own = [await call("create_tag", { name: "meeting" })];
      if (s.customer) own.push(await call("create_tag", { name: CUSTOMER + tagValue(s.customer) }));
      if (s.segment) own.push(await call("create_tag", { name: SEGMENT + tagValue(s.segment) }));
      await note(meetings, s.title, sampleBody(s), own);
    }
    await call("create_task", { input: { title: ex.task, notes: "", status: "todo", priority: 0, due: null, time: null, parent: null, book: p.book, tags: [sample, p.tag] } });
    added++;
  }
  await call("products_set_active", { id: before });
  await reload();
  return added;
}

/** Removes the example products: their sample notes go to the trash, the products and their (now empty) folders are removed. Other notes stay. */
export async function removeExampleProducts(): Promise<number> {
  const st = await call("products_status");
  const mine = st.products.filter((p) => p.about.startsWith(MARK));
  if (mine.length === 0) return 0;
  const sample = (await call("sidebar")).tags.find((t) => t.name.toLowerCase() === SAMPLE_TAG)?.id;
  const notes = await call("list_notes", { filter: { kind: "all" }, query: "" });
  let removed = 0;
  for (const p of mine) {
    const m = await call("products_members", { id: p.id });
    const own = new Set(m.notes);
    for (const n of notes) if (own.has(n.id) && sample && n.tags.includes(sample)) { await call("trash_note", { id: n.id }); removed++; }
  }
  for (const p of mine) {
    await call("products_delete", { id: p.id }); // never deletes notes
    const books = (await call("sidebar")).books;
    const below = (root: string): string[] => books.filter((b) => b.parent === root).flatMap((b) => [...below(b.id), b.id]);
    for (const id of p.book ? [...below(p.book), p.book] : []) { try { await call("delete_book", { id }); } catch { /* a folder that is still in use stays; its notes move up, never lost */ } }
    removed++;
  }
  return removed;
}
