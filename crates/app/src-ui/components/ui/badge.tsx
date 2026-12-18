import { cva, type VariantProps } from "class-variance-authority";
import type { CSSProperties, ReactNode } from "react";
import { cn } from "./cn";
import { tagColor } from "../../ui";

// shadcn/ui's Badge. "red" and "amber" use the app's tinted chip colours (they follow the theme).
export const badgeVariants = cva("inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium whitespace-nowrap", {
  variants: {
    variant: { default: "bg-muted text-foreground", red: "chip red", amber: "chip amber", green: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100" },
    big: { true: "text-sm", false: "text-xs" },
  },
  defaultVariants: { variant: "default", big: false },
});

export function Badge({ variant, big, className, children }: VariantProps<typeof badgeVariants> & { className?: string; children: ReactNode }) {
  return <span className={cn(badgeVariants({ variant, big }), className)}>{children}</span>;
}

/** A tag: its own colour as a tinted background, with readable text. */
export function TagBadge({ tag }: { tag: { name: string; color?: string | null } }) {
  return <span className="chip tag-chip" style={{ "--c": tagColor(tag) } as CSSProperties}>{tag.name}</span>;
}
