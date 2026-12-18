// The narrow icon strip at the left edge (like a tool-window bar): one click to a main page, with the open one marked.

import { go, nav } from "./nav";
import type { Page } from "./types";
import { NAV_ICONS } from "./ui";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { S } from "./store";
import { Tip } from "./components/ui/tooltip";

const TOP: [Page, string, string][] = [
  ["today", "Today", NAV_ICONS.today], ["upcoming", "Upcoming", NAV_ICONS.upcoming], ["calendar", "Calendar", NAV_ICONS.calendar], ["tasks", "Board", NAV_ICONS.tasks], ["events", "Events", NAV_ICONS.events], ["notes", "Notes", NAV_ICONS.notes],
  ["meetings", "Meetings", NAV_ICONS.meetings], ["ask", "Ask", NAV_ICONS.ask], ["graph", "Graph", NAV_ICONS.graph],
];
const BOTTOM: [Page, string, string][] = [["brief", "Briefing", NAV_ICONS.brief], ["product", "Product", NAV_ICONS.product], ["secrets", "Secrets", NAV_ICONS.secrets]];

function StripButton({ page, label, icon }: { page: Page; label: string; icon: string }) {
  const on = nav.route.page === page;
  const due = page === "today" ? S.tasks.filter((x) => !x.parent && x.status !== "done" && x.due && x.due <= S.today).length + S.events.filter((e) => e.date === S.today).length : 0;
  return (
    <Tip text={label} side="right">
      <Button variant="ghost" size="icon" aria-label={label} aria-current={on ? "page" : undefined} className={"strip-btn" + (on ? " on" : "")} onClick={() => go({ page })}>
        <Icon name={icon} className="size-[18px]" />
        {due > 0 && <span className="strip-badge" aria-label={`${due} due`}>{due}</span>}
      </Button>
    </Tip>
  );
}

export function Strip() {
  return (
    <>
      <div className="strip-group">{TOP.map(([p, l, i]) => <StripButton key={p} page={p} label={l} icon={i} />)}</div>
      <div className="strip-group">{BOTTOM.map(([p, l, i]) => <StripButton key={p} page={p} label={l} icon={i} />)}</div>
    </>
  );
}
