// The narrow icon strip at the left edge (like a tool-window bar): one click to a main page, with the open one marked.

import { go, nav } from "./nav";
import type { Page } from "./types";
import { NAV_ICONS } from "./ui";
import { Button } from "./components/ui/button";
import { Icon } from "./components/ui/icon";
import { S } from "./store";
import { Tip } from "./components/ui/tooltip";

type Entry = [Page, string, string];
// Grouped by what they are for, with a thin line between groups: planning, notes and meetings, then insight.
const GROUPS: { label: string; items: Entry[] }[] = [
  { label: "Planning", items: [["today", "Today", NAV_ICONS.today], ["upcoming", "Upcoming", NAV_ICONS.upcoming], ["calendar", "Calendar", NAV_ICONS.calendar], ["tasks", "Board", NAV_ICONS.tasks], ["events", "Events", NAV_ICONS.events]] },
  { label: "Notes and meetings", items: [["notes", "Notes", NAV_ICONS.notes], ["meetings", "Meetings", NAV_ICONS.meetings], ["graph", "Graph", NAV_ICONS.graph]] },
  { label: "Ask and insight", items: [["ask", "Ask", NAV_ICONS.ask], ["brief", "Briefing", NAV_ICONS.brief], ["product", "Product", NAV_ICONS.product]] },
];
const BOTTOM: Entry[] = [["secrets", "Secrets", NAV_ICONS.secrets]];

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
      <div className="strip-top">
        {GROUPS.map((g, n) => (
          <div key={g.label} role="group" aria-label={g.label} className="strip-group">
            {n > 0 && <span className="strip-sep" aria-hidden="true" />}
            {g.items.map(([p, l, i]) => <StripButton key={p} page={p} label={l} icon={i} />)}
          </div>
        ))}
      </div>
      <div className="strip-group">{BOTTOM.map(([p, l, i]) => <StripButton key={p} page={p} label={l} icon={i} />)}</div>
    </>
  );
}
