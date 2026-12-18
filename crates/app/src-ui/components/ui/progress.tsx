import * as ProgressPrimitive from "@radix-ui/react-progress";
import { cn } from "./cn";

/** shadcn/ui's Progress (Radix), 0 to 100. */
export function Progress({ value, className, ...rest }: { value: number; className?: string; "aria-label"?: string }) {
  return (
    <ProgressPrimitive.Root value={value} max={100} className={cn("relative h-2 w-32 overflow-hidden rounded-full bg-muted", className)} {...rest}>
      <ProgressPrimitive.Indicator className="h-full bg-primary transition-[width]" style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </ProgressPrimitive.Root>
  );
}
