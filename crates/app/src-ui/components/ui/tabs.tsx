import type { ReactNode } from "react";
import { cn } from "./cn";

/** A row of tabs (role="tablist"); the active one is marked with aria-selected. */
export function Tabs<T extends string>({ value, onValueChange, tabs, label }: { value: T; onValueChange: (v: T) => void; label: string; tabs: { value: T; label: string; count?: ReactNode }[] }) {
  return (
    <div role="tablist" aria-label={label} className="mb-3 flex gap-2">
      {tabs.map((t) => (
        <button key={t.value} role="tab" type="button" aria-selected={value === t.value} onClick={() => onValueChange(t.value)}
          className={cn("inline-flex items-center gap-2 rounded-full border-0 px-3.5 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring",
            value === t.value ? "bg-primary text-primary-foreground" : "bg-transparent text-muted-foreground hover:text-foreground")}>
          {t.label}{t.count !== undefined && <span className="font-normal opacity-80">{t.count}</span>}
        </button>
      ))}
    </div>
  );
}
