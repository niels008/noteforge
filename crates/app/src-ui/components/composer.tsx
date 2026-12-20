// The one input bar used wherever you type a question or message: a rounded field that grows with the text, optional icon
// buttons, and a round send button. Enter sends, Shift+Enter adds a line. Used by the Ask page, the note chat, the product
// start screen and the "Ask anything" bar at the bottom of a note, so they all look and behave the same.
import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "./ui/cn";
import { Button } from "./ui/button";
import { Icon } from "./ui/icon";

export interface ComposerProps {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  placeholder: string;
  label: string;
  /** Disables typing and sending (an answer is being written). */
  busy?: boolean;
  /** Disables only sending (for example no model is ready). */
  sendDisabled?: boolean;
  autoFocus?: boolean;
  /** The start screen: a taller field. */
  large?: boolean;
  /** Icon buttons shown before the send button. */
  children?: ReactNode;
}

export function Composer({ value, onChange, onSend, placeholder, label, busy = false, sendDisabled = false, autoFocus = false, large = false, children }: ComposerProps) {
  const box = useRef<HTMLTextAreaElement>(null);
  useEffect(() => { const el = box.current; if (el) { el.style.height = "auto"; el.style.height = Math.min(el.scrollHeight, 200) + "px"; } }, [value]);
  return (
    <form className={cn("flex items-end gap-2 rounded-3xl border border-border bg-muted/50 shadow-xs focus-within:border-ring focus-within:ring-2 focus-within:ring-ring/30", large ? "p-3 pl-5" : "p-2 pl-4")}
      onSubmit={(e) => { e.preventDefault(); onSend(); }}>
      <textarea ref={box} aria-label={label} rows={1} maxLength={2000} autoFocus={autoFocus} disabled={busy}
        className={cn("max-h-[200px] grow resize-none self-center border-0 bg-transparent py-1.5 text-foreground outline-none composer-input placeholder:text-muted-foreground", large ? "min-h-14 text-base" : "min-h-9 text-[15px]")}
        placeholder={placeholder} value={value} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); onSend(); } }} />
      {children}
      <Button variant="default" type="submit" size="icon" className="size-9 rounded-full" aria-label="Ask" disabled={busy || sendDisabled || !value.trim()}><Icon name="arrow-up" className="size-4" /></Button>
    </form>
  );
}

/** A round, quiet icon button for the composer. */
export function ComposerButton({ label, icon, onClick, disabled }: { label: string; icon: string; onClick: () => void; disabled?: boolean }) {
  return <Button variant="ghost" size="icon" type="button" className="size-9 rounded-full text-muted-foreground" aria-label={label} title={label} disabled={disabled} onClick={onClick}><Icon name={icon} className="size-4" /></Button>;
}
