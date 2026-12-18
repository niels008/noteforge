import * as TabsPrimitive from "@radix-ui/react-tabs";
import type { ReactNode } from "react";
import { cn } from "./cn";

/** shadcn/ui's Tabs (Radix) as a row of tabs; the page shows the content for the chosen value itself. */
export function Tabs<T extends string>({ value, onValueChange, tabs, label }: { value: T; onValueChange: (v: T) => void; label: string; tabs: { value: T; label: string; count?: ReactNode }[] }) {
  return (
    <TabsPrimitive.Root value={value} onValueChange={(v) => onValueChange(v as T)}>
      <TabsPrimitive.List aria-label={label} className="mb-3 flex gap-2">
        {tabs.map((t) => (
          <TabsPrimitive.Trigger key={t.value} value={t.value}
            className={cn("inline-flex cursor-pointer items-center gap-2 rounded-md border-0 px-3.5 py-1.5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-ring",
              "bg-transparent text-muted-foreground hover:text-foreground data-[state=active]:bg-primary data-[state=active]:text-primary-foreground")}>
            {t.label}{t.count !== undefined && <span className="font-normal opacity-80">{t.count}</span>}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
    </TabsPrimitive.Root>
  );
}
