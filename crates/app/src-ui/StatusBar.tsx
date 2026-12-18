// The thin bar at the bottom: where you are (page > folder > note), your vault, how much is open, and where Ask answers.

import { useEffect, useState } from "react";
import { nav } from "./nav";
import { S } from "./store";
import { call } from "./ui";
import { Icon } from "./components/ui/icon";

const TITLES: Record<string, string> = {
  today: "Today", upcoming: "Upcoming", calendar: "Calendar", notes: "Notes", meetings: "Meetings", ask: "Ask", brief: "Briefing", product: "Product",
  graph: "Graph", secrets: "Secrets", tasks: "Board", events: "Events", settings: "Settings", scope: "Notebook",
};

function crumbs(): string[] {
  const out = [TITLES[nav.route.page] ?? nav.route.page];
  if (nav.item?.kind === "note") {
    const n = S.notes.find((x) => x.id === nav.item?.id);
    if (n) out.push(...n.id.replace(/\.md$/, "").split("/"));
  } else if (nav.item) {
    out.push(nav.item.kind === "task" ? "Task" : "Event");
  }
  return out;
}

export function StatusBar() {
  const [engine, setEngine] = useState<"local" | "claude">("local");
  const [vault, setVault] = useState("");
  useEffect(() => {
    call("claude_status").then((c) => setEngine(c.enabled ? "claude" : "local")).catch(() => {});
    call("vault_info").then((v) => setVault(v.path.split(/[\\/]/).filter(Boolean).pop() ?? "")).catch(() => {});
  });
  const open = S.tasks.filter((t) => !t.parent && t.status !== "done").length;
  const parts = crumbs();
  return (
    <>
      <nav className="crumbs" aria-label="Where you are">
        {parts.map((p, i) => <span key={i} className={i === parts.length - 1 ? "crumb last" : "crumb"}>{i > 0 && <span className="sep" aria-hidden>›</span>}{p}</span>)}
      </nav>
      <span className="sb-spacer" />
      {vault && <span className="sb-item" title="Your vault"><Icon name="folder" className="size-3.5" />{vault}</span>}
      <span className="sb-item">{S.side.total} notes</span>
      <span className="sb-item">{open} open tasks</span>
      <span className={"sb-item" + (engine === "claude" ? " cloud" : "")} title={engine === "claude" ? "Ask sends the matching passages to Anthropic (Settings)" : "Ask answers on this computer"}>
        <Icon name={engine === "claude" ? "sparkles" : "lock-keyhole"} className="size-3.5" />{engine === "claude" ? "Ask: Claude" : "Ask: on this computer"}
      </span>
    </>
  );
}
