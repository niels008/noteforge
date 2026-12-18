import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "./cn";

// shadcn/ui's Alert: a short message in a box. The destructive one is announced to screen readers (role="alert").
const alertVariants = cva("relative w-full rounded-lg border px-4 py-3 text-sm", {
  variants: { variant: { default: "border-border bg-background text-foreground", destructive: "border-destructive/50 text-destructive" } },
  defaultVariants: { variant: "default" },
});

export const Alert = ({ variant, className, ...rest }: HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>) =>
  <div role={variant === "destructive" ? "alert" : "status"} className={cn(alertVariants({ variant }), className)} {...rest} />;
