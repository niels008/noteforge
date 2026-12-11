import type { CSSProperties, ReactNode } from "react";
import { cn } from "./cn";
import { tagColor } from "../../ui";

const VARIANTS = {
  default: "bg-muted text-foreground",
  red: "chip red",
  amber: "chip amber",
} as const;

/** A small rounded label (shadcn Badge). */
export function Badge({ variant = "default", big = false, className, children }: { variant?: keyof typeof VARIANTS; big?: boolean; className?: string; children: ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium whitespace-nowrap", big ? "text-sm" : "text-xs", VARIANTS[variant], className)}>{children}</span>;
}

/** A tag: its own colour as a tinted background, with readable text. */
export function TagBadge({ tag }: { tag: { name: string; color?: string | null } }) {
  return <span className="chip tag-chip" style={{ "--c": tagColor(tag) } as CSSProperties}>{tag.name}</span>;
}
