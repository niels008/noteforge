// What the assistant knows about where you are: the open note (its live text, including edits not saved yet), the open task or
// event, or just the page. Evaluated when you send a message, so a question always refers to what is on screen now.

import type { AskFocus } from "./bindings/AskFocus";
import { nav } from "./nav";
import { noteContext } from "./notes";
import { S } from "./store";

const PAGE_TITLES: Record<string, string> = {
  today: "Today", upcoming: "Upcoming", calendar: "Calendar", notes: "Notes", meetings: "Meetings", ask: "Ask", brief: "Briefing", product: "Product",
  graph: "Graph", secrets: "Secrets", tasks: "Board", events: "Events", settings: "Settings", scope: "Notebook",
};

export interface Context { kind: "note" | "task" | "event" | "page"; label: string; focus: AskFocus }

export function assistantContext(): Context {
  const item = nav.item;
  if (item?.kind === "note") {
    const n = noteContext();
    if (n && n.id === item.id) {
      const title = n.title || S.notes.find((x) => x.id === n.id)?.title || "Untitled";
      return { kind: "note", label: title, focus: { id: n.id, title, text: n.text } };
    }
  }
  if (item?.kind === "task") {
    const t = S.tasks.find((x) => x.id === item.id);
    if (t) return { kind: "task", label: t.title, focus: { title: `Task: ${t.title}`, text: [`Task: ${t.title}`, `Status: ${t.status}`, t.due ? `Due: ${t.due}${t.time ? " " + t.time : ""}` : "", t.notes ? `Notes:\n${t.notes}` : ""].filter(Boolean).join("\n") } };
  }
  if (item?.kind === "event") {
    const e = S.events.find((x) => x.id === item.id);
    if (e) return { kind: "event", label: e.title, focus: { title: `Event: ${e.title}`, text: [`Event: ${e.title}`, `Date: ${e.date}${e.start ? " " + e.start + (e.end ? "–" + e.end : "") : ""}`, e.notes ? `Notes:\n${e.notes}` : ""].filter(Boolean).join("\n") } };
  }
  const page = PAGE_TITLES[nav.route.page] ?? nav.route.page;
  return { kind: "page", label: page, focus: { title: page, text: "" } };
}

/** Starter questions that fit what is open. */
export function starters(c: Context): [string, string][] {
  if (c.kind === "note") return [["file-text", "Summarize this note"], ["list-checks", "What should I follow up on?"], ["pencil", "Rewrite this to be clearer and shorter"], ["mail", "Draft a follow-up email based on this note"]];
  if (c.kind === "task" || c.kind === "event") return [["list-checks", "Break this down into smaller tasks"], ["file-text", "Write a short note to prepare for this"], ["lightbulb", "What could go wrong here?"]];
  return [["square-check-big", "What are my open action items?"], ["file-text", "Draft a note about…"], ["lightbulb", "Which tasks should I do first today?"]];
}
