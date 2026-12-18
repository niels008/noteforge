import * as SelectPrimitive from "@radix-ui/react-select";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";
import { cn } from "./cn";
import { Icon } from "./icon";

// shadcn/ui's Select (Radix: custom menu, keyboard and screen-reader support). It is used like a native select,
// with <option> children and an onChange that receives { target: { value } }, so pages did not need to change.
// Radix does not allow an empty value for an item, so "" is mapped to a placeholder value.
const EMPTY = "__empty__";
type OptionProps = { value?: string | number; children?: ReactNode; disabled?: boolean };

export interface SelectProps {
  value: string;
  onChange?: (e: { target: { value: string } }) => void;
  disabled?: boolean;
  className?: string;
  children: ReactNode;
  "aria-label"?: string;
  id?: string;
}

const textOf = (n: ReactNode): string => (Array.isArray(n) ? n.map(textOf).join("") : typeof n === "string" || typeof n === "number" ? String(n) : "");

export function Select({ value, onChange, disabled, className, children, ...rest }: SelectProps) {
  const options = Children.toArray(children).flatMap((c) => {
    if (!isValidElement(c) || c.type !== "option") return [];
    const p = (c as ReactElement<OptionProps>).props;
    const label = textOf(p.children);
    return [{ value: String(p.value ?? label), label, disabled: p.disabled }];
  });
  return (
    <SelectPrimitive.Root value={value === "" ? EMPTY : value} disabled={disabled} onValueChange={(v) => onChange?.({ target: { value: v === EMPTY ? "" : v } })}>
      <SelectPrimitive.Trigger {...rest}
        className={cn("inline-flex h-9 w-full min-w-0 cursor-pointer items-center justify-between gap-2 rounded-md border border-input bg-background px-3 text-sm text-foreground shadow-xs",
          "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 data-[placeholder]:text-muted-foreground", className)}>
        <span className="truncate"><SelectPrimitive.Value /></span>
        <SelectPrimitive.Icon asChild><Icon name="chevron-down" className="size-4 shrink-0 opacity-60" /></SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content position="popper" sideOffset={4}
          className="z-[60] max-h-72 min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-border bg-background text-foreground shadow-lg">
          <SelectPrimitive.Viewport className="p-1">
            {options.map((o) => (
              <SelectPrimitive.Item key={o.value} value={o.value === "" ? EMPTY : o.value} disabled={o.disabled}
                className="relative flex cursor-pointer items-center rounded-sm py-1.5 pr-8 pl-2 text-sm outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-muted">
                <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="absolute right-2 inline-flex"><Icon name="check" className="size-4" /></SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
