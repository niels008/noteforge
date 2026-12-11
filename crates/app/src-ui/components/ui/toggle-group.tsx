import type { ReactNode } from "react";
import { cn } from "./cn";

/** A segmented single-choice control (shadcn ToggleGroup type="single"). Each item needs a text label for screen readers. */
export function ToggleGroup<T extends string>({ value, onValueChange, items, label }: { value: T; onValueChange: (v: T) => void; label: string; items: { value: T; label: string; content: ReactNode }[] }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border border-border bg-background p-0.5 shadow-xs">
      {items.map((it) => (
        <button key={it.value} type="button" title={it.label} aria-label={it.label} aria-pressed={value === it.value} onClick={() => onValueChange(it.value)}
          className={cn("inline-flex h-8 min-w-9 items-center justify-center rounded-sm px-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-ring",
            value === it.value ? "bg-primary text-primary-foreground" : "hover:bg-muted")}>{it.content}</button>
      ))}
    </div>
  );
}
