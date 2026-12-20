// One group of a list (Overdue, Today, a day…): its own bordered panel with a title and how many items it holds.
// Used by the Inbox list, the Today page, the Tasks list and the Briefing so every grouped list looks the same.
import type { ReactNode } from "react";

export function GroupPanel({ title, count, tone, children }: { title: string; count: number; tone?: "alert"; children: ReactNode }) {
  return (
    <section className={`group-panel${tone ? " " + tone : ""}`} aria-label={title}>
      <header className="group-panel-head"><h3>{title}</h3><span className="count">{count}</span></header>
      {children}
    </section>
  );
}
