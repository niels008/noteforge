import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { ComponentProps } from "react";
import { cn } from "./cn";
import { Icon } from "./icon";

// shadcn/ui's Dialog (Radix): focus trap, Escape, scroll lock and labelled by its title.
export const Dialog = DialogPrimitive.Root;
export const DialogTitle = ({ className, ...p }: ComponentProps<typeof DialogPrimitive.Title>) => <DialogPrimitive.Title className={cn("text-base font-semibold", className)} {...p} />;
export const DialogDescription = ({ className, ...p }: ComponentProps<typeof DialogPrimitive.Description>) => <DialogPrimitive.Description className={cn("text-sm text-muted-foreground", className)} {...p} />;
export const DialogFooter = ({ className, ...p }: ComponentProps<"div">) => <div className={cn("flex flex-wrap justify-end gap-2", className)} {...p} />;

export function DialogContent({ className, children, closeLabel = "Close", hideClose = false, ...p }: ComponentProps<typeof DialogPrimitive.Content> & { closeLabel?: string; hideClose?: boolean }) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/40" />
      <DialogPrimitive.Content
        className={cn("fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] w-[28rem] max-w-[92vw] -translate-x-1/2 -translate-y-1/2 flex-col gap-3 rounded-xl border border-border bg-background p-5 text-foreground shadow-lg", className)} {...p}>
        {children}
        {!hideClose && <DialogPrimitive.Close aria-label={closeLabel} className="absolute top-3 right-3 inline-flex size-7 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
          <Icon name="x" className="size-4" />
        </DialogPrimitive.Close>}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
