import * as PopoverPrimitive from "@radix-ui/react-popover";
import type { ComponentProps } from "react";
import { cn } from "./cn";

/** shadcn/ui's Popover (Radix): a small panel anchored to a button. */
export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export function PopoverContent({ className, align = "start", sideOffset = 6, ...p }: ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content align={align} sideOffset={sideOffset}
        className={cn("z-[60] w-64 rounded-md border border-border bg-background p-0 text-foreground shadow-lg outline-none", className)} {...p} />
    </PopoverPrimitive.Portal>
  );
}
