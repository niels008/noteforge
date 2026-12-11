import type { ReactNode } from "react";
import { cn } from "./cn";
import { Icon } from "./icon";

/** A segmented single-choice control (shadcn ToggleGroup type="single"). Each item needs a text label for screen readers. */
export function ToggleGroup<T extends string>({ value, onValueChange, items, label }: { value: T; onValueChange: (v: T) => void; label: string; items: { value: T; label: string; text: string; content: ReactNode }[] }) {
  return (
    <div role="group" aria-label={label} className="inline-flex rounded-md border border-border bg-background p-0.5 shadow-xs">
      {items.map((it) => (
        <button key={it.value} type="button" title={it.label} aria-label={it.label} aria-pressed={value === it.value} onClick={() => onValueChange(it.value)}
          className={cn("inline-flex h-8 items-center justify-center gap-1.5 rounded-sm px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
            value === it.value ? "bg-primary font-semibold text-primary-foreground" : "font-medium text-foreground hover:bg-muted")}>{it.content}<span>{it.text}</span>{value === it.value && <Icon name="check" className="size-3.5" />}</button>
      ))}
    </div>
  );
}
