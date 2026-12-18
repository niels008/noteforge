import { useState } from "react";
import { shortDate } from "../../dates";
import { S } from "../../store";
import { Button } from "./button";
import { Calendar } from "./calendar";
import { Icon } from "./icon";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { cn } from "./cn";

/** shadcn/ui's Date Picker: a button showing the day that opens a Calendar in a Popover. `onChange(null)` clears it (only when `clearable`). */
export function DatePicker({ value, onChange, clearable = false, placeholder = "Pick a date", className, ...rest }: {
  value: string | null; onChange: (day: string | null) => void; clearable?: boolean; placeholder?: string; className?: string; "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const pick = (d: string | null) => { setOpen(false); onChange(d); };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button className={cn("justify-start gap-2 font-normal", !value && "text-muted-foreground", className)} {...rest}>
          <Icon name="calendar" className="size-4 shrink-0 opacity-70" />{value ? shortDate(value) : placeholder}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto" data-keep-open>
        <Calendar value={value} today={S.today} onSelect={pick} />
        <div className="flex justify-between border-t border-border p-2">
          <Button variant="ghost" size="sm" onClick={() => pick(S.today)}>Today</Button>
          {clearable && value && <Button variant="ghost" size="sm" onClick={() => pick(null)}>Clear</Button>}
        </div>
      </PopoverContent>
    </Popover>
  );
}
