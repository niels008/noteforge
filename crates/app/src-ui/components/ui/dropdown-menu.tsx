import * as DropdownPrimitive from "@radix-ui/react-dropdown-menu";
import type { ComponentProps } from "react";
import { cn } from "./cn";

// shadcn/ui's DropdownMenu (Radix): a menu of actions or choices opened by a button.
export const DropdownMenu = DropdownPrimitive.Root;
export const DropdownMenuTrigger = DropdownPrimitive.Trigger;
export function DropdownMenuContent({ className, sideOffset = 4, ...p }: ComponentProps<typeof DropdownPrimitive.Content>) {
  return (
    <DropdownPrimitive.Portal>
      <DropdownPrimitive.Content sideOffset={sideOffset}
        className={cn("z-[60] min-w-40 overflow-hidden rounded-md border border-border bg-background p-1 text-foreground shadow-lg", className)} {...p} />
    </DropdownPrimitive.Portal>
  );
}
export const DropdownMenuItem = ({ className, ...p }: ComponentProps<typeof DropdownPrimitive.Item>) => (
  <DropdownPrimitive.Item className={cn("flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted", className)} {...p} />
);
