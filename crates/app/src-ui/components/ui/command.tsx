import { Command as CommandPrimitive } from "cmdk";
import type { ComponentProps } from "react";
import { cn } from "./cn";

// shadcn/ui's Command (cmdk): a search box with a filtered, keyboard-navigable list.
export const Command = ({ className, ...p }: ComponentProps<typeof CommandPrimitive>) => <CommandPrimitive className={cn("flex flex-col overflow-hidden rounded-md bg-background text-foreground", className)} {...p} />;
export const CommandInput = ({ className, ...p }: ComponentProps<typeof CommandPrimitive.Input>) => (
  <div className="border-b border-border px-3"><CommandPrimitive.Input className={cn("h-9 w-full border-0 bg-transparent text-sm outline-none placeholder:text-muted-foreground focus-visible:!outline-0", className)} {...p} /></div>
);
export const CommandList = ({ className, ...p }: ComponentProps<typeof CommandPrimitive.List>) => <CommandPrimitive.List className={cn("max-h-56 overflow-y-auto p-1", className)} {...p} />;
export const CommandEmpty = ({ className, ...p }: ComponentProps<typeof CommandPrimitive.Empty>) => <CommandPrimitive.Empty className={cn("px-2 py-3 text-center text-sm text-muted-foreground", className)} {...p} />;
export const CommandItem = ({ className, ...p }: ComponentProps<typeof CommandPrimitive.Item>) => (
  <CommandPrimitive.Item className={cn("flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm select-none data-[disabled=true]:opacity-50 data-[selected=true]:bg-muted", className)} {...p} />
);
