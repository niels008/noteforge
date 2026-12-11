import { cn } from "./cn";

/** An on/off switch (role="switch"), as in shadcn/ui. Label it with aria-label or aria-labelledby. */
export function Switch({ checked, onCheckedChange, ...rest }: { checked: boolean; onCheckedChange: (on: boolean) => void; "aria-label"?: string; "aria-labelledby"?: string; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onCheckedChange(!checked)} {...rest}
      className={cn("inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-input p-0.5 transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50", checked ? "bg-primary" : "bg-muted")}>
      <span className={cn("block size-4.5 rounded-full shadow-sm transition-transform", checked ? "translate-x-5 bg-primary-foreground" : "translate-x-0 bg-foreground")} />
    </button>
  );
}
