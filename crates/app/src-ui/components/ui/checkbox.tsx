import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { cn } from "./cn";
import { Icon } from "./icon";

/** shadcn/ui's Checkbox (Radix). Give it an aria-label, or put it inside a <Label>. */
export function Checkbox({ checked, onCheckedChange, className, ...rest }: { checked: boolean; onCheckedChange: (on: boolean) => void; className?: string; disabled?: boolean; "aria-label"?: string; id?: string }) {
  return (
    <CheckboxPrimitive.Root checked={checked} onCheckedChange={(c) => onCheckedChange(c === true)} {...rest}
      className={cn("inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-input bg-background shadow-xs transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-transparent data-[state=checked]:bg-primary data-[state=checked]:text-primary-foreground", className)}>
      <CheckboxPrimitive.Indicator><Icon name="check" className="size-3.5" /></CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}
