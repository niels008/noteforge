import type { ReactNode } from "react";

/** A label wrapping one control, so clicking the text focuses it and screen readers announce it. */
export const Field = ({ label, children }: { label: string; children: ReactNode }) => (
  <label className="flex flex-col gap-1.5 text-sm"><span className="text-muted-foreground">{label}</span>{children}</label>
);
