import { useState } from "react";
import { fromMinutes } from "../../dates";
import { Button } from "./button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "./command";
import { Icon } from "./icon";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { cn } from "./cn";

const SLOTS = Array.from({ length: 96 }, (_, i) => fromMinutes(i * 15));
const typedTime = (q: string): string | null => {
  const m = /^(\d{1,2})(?:[:.]?(\d{2}))?$/.exec(q.trim());
  if (!m) return null;
  const h = Number(m[1]), min = Number(m[2] ?? 0);
  return h < 24 && min < 60 ? fromMinutes(h * 60 + min) : null;
};

/** A time picker built like shadcn's Combobox: a button that opens a searchable list of quarter hours. You can also type any time like 9:20. */
export function TimePicker({ value, onChange, disabled, clearable = false, className, ...rest }: {
  value: string | null; onChange: (time: string | null) => void; disabled?: boolean; clearable?: boolean; className?: string; "aria-label"?: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const pick = (t: string | null) => { setOpen(false); setQ(""); onChange(t); };
  const typed = typedTime(q);
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <Button disabled={disabled} className={cn("justify-start gap-2 font-normal", !value && "text-muted-foreground", className)} {...rest}>
          <Icon name="clock" className="size-4 shrink-0 opacity-70" />{value ?? "Time"}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-40" data-keep-open>
        <Command>
          <CommandInput autoFocus placeholder="Type a time" aria-label="Time" value={q} onValueChange={setQ} />
          <CommandList>
            <CommandEmpty>Use a time like 9:20</CommandEmpty>
            {typed && !SLOTS.includes(typed) && <CommandItem forceMount value={`__typed ${typed}`} onSelect={() => pick(typed)}>{typed}</CommandItem>}
            {SLOTS.map((t) => <CommandItem key={t} value={t} onSelect={() => pick(t)} ref={(el) => { if (open && t === value) el?.scrollIntoView({ block: "center" }); }}>{t}{t === value && <Icon name="check" className="ml-auto size-4" />}</CommandItem>)}
          </CommandList>
        </Command>
        {clearable && value && <div className="border-t border-border p-1"><Button variant="ghost" size="sm" className="w-full" onClick={() => pick(null)}>Clear</Button></div>}
      </PopoverContent>
    </Popover>
  );
}
