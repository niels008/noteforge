import { useState } from "react";
import { monthGrid, monthTitle, parseYmd } from "../../dates";
import { Button } from "./button";
import { Icon } from "./icon";
import { cn } from "./cn";

const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

/** shadcn/ui's Calendar: a month grid to pick one day. Dates are "YYYY-MM-DD" strings; weeks start on Monday. */
export function Calendar({ value, today, onSelect }: { value: string | null; today: string; onSelect: (day: string) => void }) {
  const start = parseYmd(value || today);
  const [view, setView] = useState({ y: start.getFullYear(), m: start.getMonth() });
  const move = (n: number) => setView((v) => { const d = new Date(v.y, v.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const weeks = monthGrid(view.y, view.m);
  return (
    <div className="p-3">
      <div className="mb-2 flex items-center justify-between">
        <Button variant="ghost" size="icon" className="size-7" aria-label="Previous month" onClick={() => move(-1)}><Icon name="chevron-left" /></Button>
        <span className="text-sm font-medium" aria-live="polite">{monthTitle(view.y, view.m)}</span>
        <Button variant="ghost" size="icon" className="size-7" aria-label="Next month" onClick={() => move(1)}><Icon name="chevron-right" /></Button>
      </div>
      <div className="grid grid-cols-7 text-center text-xs text-muted-foreground">{WEEKDAYS.map((d) => <span key={d} className="py-1">{d}</span>)}</div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {weeks.flat().map((d) => {
          const inMonth = parseYmd(d).getMonth() === view.m;
          const picked = d === value;
          return (
            <Button key={d} variant={picked ? "default" : "ghost"} size="icon" aria-label={d} aria-pressed={picked}
              className={cn("size-8 text-sm font-normal", !inMonth && "text-muted-foreground opacity-50", d === today && !picked && "border-border font-semibold")}
              onClick={() => onSelect(d)}>{parseYmd(d).getDate()}</Button>
          );
        })}
      </div>
    </div>
  );
}
