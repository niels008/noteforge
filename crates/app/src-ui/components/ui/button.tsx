import type { ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

// Variants and sizes follow shadcn/ui and Rust/UI's Button. Use these instead of a bare <button>: the page has
// no CSS reset, so a bare button looks like the browser's own grey button.
const VARIANTS = {
  /** The main action of a page or dialog. */
  default: "border-transparent bg-primary text-primary-foreground shadow-xs hover:opacity-90",
  /** A quieter filled button. */
  secondary: "border-transparent bg-muted text-foreground hover:bg-border",
  /** The usual button: outlined. */
  outline: "border-border bg-background text-foreground shadow-xs hover:bg-muted",
  /** No box until hovered: for rows and toolbars. */
  ghost: "border-transparent bg-transparent text-foreground hover:bg-muted",
  destructive: "border-transparent bg-destructive text-destructive-foreground shadow-xs hover:opacity-90",
  /** Looks like a link, behaves like a button. */
  link: "border-transparent h-auto rounded-sm bg-transparent p-0 text-foreground underline underline-offset-2 hover:opacity-80",
} as const;

const SIZES = {
  sm: "h-8 gap-1.5 px-3 text-xs",
  md: "h-9 gap-2 px-4 text-sm",
  icon: "size-9 p-0 text-sm",
} as const;

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> { variant?: keyof typeof VARIANTS; size?: keyof typeof SIZES }

export function Button({ variant = "outline", size = "md", className, type = "button", ...rest }: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md border font-medium whitespace-nowrap",
        "transition-[background-color,opacity,transform] duration-100 active:translate-y-px",
        "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50",
        variant === "link" ? undefined : SIZES[size],
        VARIANTS[variant], className)}
      {...rest}
    />
  );
}

/** A full-width, left-aligned button for a row in a list (a task, an event, a note). */
export function RowButton({ className, ...rest }: ButtonProps) {
  return <Button variant="ghost" className={cn("h-auto w-full justify-start gap-2 px-2 py-1.5 text-left font-normal whitespace-normal", className)} {...rest} />;
}

/** A small outlined button that names something you can open (a source note, a Jira key). */
export function Chip({ className, ...rest }: Omit<ButtonProps, "variant" | "size">) {
  return <Button variant="outline" size="sm" className={cn("h-6 gap-1 rounded-md px-1.5 text-xs font-normal shadow-none", className)} {...rest} />;
}

/** Inline text that opens something. */
export function LinkButton({ className, ...rest }: Omit<ButtonProps, "variant" | "size">) {
  return <Button variant="link" className={cn("inline font-normal", className)} {...rest} />;
}
