import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./cn";
import { Icon } from "./icon";

export const Card = ({ className, ...rest }: HTMLAttributes<HTMLDivElement>) =>
  <div className={cn("rounded-xl border border-border bg-background text-foreground shadow-xs", className)} {...rest} />;

/** One settings row: icon, title, a line of help text, and optional controls on the right. */
export function SettingRow({ icon, title, text, children, className }: { icon: string; title: string; text?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <Card className={cn("flex items-center gap-3 p-3", className)}>
      <Icon name={icon} className="size-5 shrink-0" />
      <div className="min-w-0 grow"><b className="block">{title}</b>{text && <div className="text-sm text-muted-foreground">{text}</div>}</div>
      {children}
    </Card>
  );
}
