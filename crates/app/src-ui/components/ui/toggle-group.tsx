import * as ToggleGroupPrimitive from "@radix-ui/react-toggle-group";
import type { ReactNode } from "react";
import { cn } from "./cn";
import { Icon } from "./icon";

/** shadcn/ui's ToggleGroup type="single" (Radix). Each item needs a text label for screen readers. */
export function ToggleGroup<T extends string>({ value, onValueChange, items, label }: { value: T; onValueChange: (v: T) => void; label: string; items: { value: T; label: string; text: string; content: ReactNode }[] }) {
  return (
    <ToggleGroupPrimitive.Root type="single" value={value} aria-label={label} onValueChange={(v) => { if (v) onValueChange(v as T); }}
      className="inline-flex rounded-md border border-border bg-background p-0.5 shadow-xs">
      {items.map((it) => (
        <ToggleGroupPrimitive.Item key={it.value} value={it.value} title={it.label} aria-label={it.label}
          className={cn("inline-flex h-8 cursor-pointer items-center justify-center gap-1.5 rounded-sm border-0 px-3 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
            "bg-transparent font-medium text-foreground hover:bg-muted data-[state=on]:bg-primary data-[state=on]:font-semibold data-[state=on]:text-primary-foreground")}>
          {it.content}<span>{it.text}</span>{value === it.value && <Icon name="check" className="size-3.5" />}
        </ToggleGroupPrimitive.Item>
      ))}
    </ToggleGroupPrimitive.Root>
  );
}
