import * as LabelPrimitive from "@radix-ui/react-label";
import type { ComponentProps } from "react";
import { cn } from "./cn";

/** shadcn/ui's Label (Radix): clicking it focuses its control. */
export const Label = ({ className, ...rest }: ComponentProps<typeof LabelPrimitive.Root>) =>
  <LabelPrimitive.Root className={cn("select-none", className)} {...rest} />;
