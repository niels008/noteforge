import type { SelectHTMLAttributes } from "react";
import { cn } from "./cn";

/** A native select styled like shadcn's (native keeps keyboard and screen-reader behaviour for free). */
export const Select = ({ className, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) =>
  <select className={cn("h-9 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50", className)} {...rest} />;
