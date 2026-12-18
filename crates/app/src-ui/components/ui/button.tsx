import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { cn } from "./cn";

// shadcn/ui's Button: variants and sizes with class-variance-authority, `asChild` through Radix Slot.
// There is no CSS reset in the page, so always use this instead of a bare <button>.
export const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md border font-medium whitespace-nowrap transition-[background-color,opacity,transform] duration-100 active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:pointer-events-none disabled:opacity-50",
  {
    variants: {
      variant: {
        /** The main action of a page or dialog. */
        default: "border-transparent bg-primary text-primary-foreground shadow-xs hover:opacity-90",
        secondary: "border-transparent bg-muted text-foreground hover:bg-border",
        /** The usual button: outlined. */
        outline: "border-border bg-background text-foreground shadow-xs hover:bg-muted",
        /** No box until hovered: for rows and toolbars. */
        ghost: "border-transparent bg-transparent text-foreground hover:bg-muted",
        destructive: "border-transparent bg-destructive text-destructive-foreground shadow-xs hover:opacity-90",
        /** Looks like a link, behaves like a button. */
        link: "h-auto rounded-sm border-transparent bg-transparent p-0 text-foreground underline underline-offset-2 hover:opacity-80",
      },
      size: {
        sm: "h-8 gap-1.5 px-3 text-xs",
        md: "h-9 gap-2 px-4 text-sm",
        icon: "size-9 p-0 text-sm",
      },
    },
    defaultVariants: { variant: "outline", size: "md" },
  },
);

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> { asChild?: boolean }

export function Button({ variant, size, asChild = false, className, type = "button", ...rest }: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return <Comp {...(asChild ? {} : { type })} className={cn(buttonVariants({ variant, size: variant === "link" ? null : size }), className)} {...rest} />;
}

/** A full-width, left-aligned button for a row in a list (a task, an event, a note). */
export function RowButton({ className, ...rest }: ButtonProps) {
  return <Button variant="ghost" className={cn("h-auto w-full justify-start gap-2 px-2 py-1.5 text-left font-normal whitespace-normal", className)} {...rest} />;
}

/** A small outlined button that names something you can open (a source note, a Jira key). */
export function Chip({ className, ...rest }: Omit<ButtonProps, "variant" | "size">) {
  return <Button variant="outline" size="sm" className={cn("h-6 gap-1 px-1.5 font-normal shadow-none", className)} {...rest} />;
}

/** Inline text that opens something. */
export function LinkButton({ className, ...rest }: Omit<ButtonProps, "variant" | "size">) {
  return <Button variant="link" className={cn("inline font-normal", className)} {...rest} />;
}
