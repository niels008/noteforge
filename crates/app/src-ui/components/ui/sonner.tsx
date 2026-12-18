import { Toaster as Sonner } from "sonner";

/** shadcn/ui's Sonner toaster, themed with the app's colours. Show messages with `toast()` from ../../ui. */
export const Toaster = () => (
  <Sonner position="bottom-center" duration={2500}
    toastOptions={{ classNames: { toast: "!bg-background !text-foreground !border !border-border !shadow-lg", error: "!border-destructive/60 !text-destructive" } }} />
);
