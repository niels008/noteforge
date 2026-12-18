import { useState } from "react";
import { Button } from "./button";
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from "./command";
import { Icon } from "./icon";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";

/** A button that opens a searchable list (shadcn's Combobox: Popover + Command). Typing something new offers to use it as typed. */
export function Combobox({ label, placeholder, options, onPick, createText }: { label: string; placeholder: string; options: string[]; onPick: (value: string) => void; createText?: (typed: string) => string }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const typed = q.trim();
  const pick = (v: string) => { setOpen(false); setQ(""); onPick(v); };
  return (
    <Popover open={open} onOpenChange={(o) => { setOpen(o); if (!o) setQ(""); }}>
      <PopoverTrigger asChild>
        <Button size="sm" className="h-7 gap-1 border-dashed px-2.5 font-normal text-muted-foreground shadow-none" aria-label={label}><Icon name="plus" className="size-3.5" />{label}</Button>
      </PopoverTrigger>
      <PopoverContent>
        <Command>
          <CommandInput autoFocus placeholder={placeholder} aria-label={label} value={q} onValueChange={setQ} />
          <CommandList>
            <CommandEmpty>{createText ? "Type a name to add it." : "No match."}</CommandEmpty>
            {options.map((o) => <CommandItem key={o} value={o} onSelect={() => pick(o)}>{o}</CommandItem>)}
            {createText && typed && !options.some((o) => o.toLowerCase() === typed.toLowerCase()) && (
              <CommandItem forceMount value={`__create__ ${typed}`} onSelect={() => pick(typed)}>{createText(typed)}</CommandItem>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
