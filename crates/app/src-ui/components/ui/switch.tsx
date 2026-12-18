import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "./cn";

/** shadcn/ui's Switch (Radix). Label it with aria-label or aria-labelledby. */
export function Switch({ checked, onCheckedChange, ...rest }: { checked: boolean; onCheckedChange: (on: boolean) => void; "aria-label"?: string; "aria-labelledby"?: string; disabled?: boolean }) {
  return (
    <SwitchPrimitive.Root checked={checked} onCheckedChange={onCheckedChange} {...rest}
      className={cn("inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border border-input p-0.5 transition-colors",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary data-[state=unchecked]:bg-muted")}>
      <SwitchPrimitive.Thumb className="block size-4.5 rounded-full shadow-sm transition-transform data-[state=checked]:translate-x-5 data-[state=checked]:bg-primary-foreground data-[state=unchecked]:translate-x-0 data-[state=unchecked]:bg-foreground" />
    </SwitchPrimitive.Root>
  );
}
