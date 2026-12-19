// One search box for every page: a magnifier inside the field, the same border and focus ring as other inputs.
import type { ComponentProps } from "react";
import { Icon } from "./ui/icon";
import { Input } from "./ui/input";
import { cn } from "./ui/cn";

export function SearchField({ className, ...p }: Omit<ComponentProps<typeof Input>, "type">) {
  return (
    <div className={cn("relative", className)}>
      <Icon name="search" className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <Input type="text" role="searchbox" className="pl-9" autoComplete="off" spellCheck={false} {...p} />
    </div>
  );
}
