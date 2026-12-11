import type { ReactNode } from "react";

export const PageHeader = ({ title, sub, children }: { title: string; sub?: string; children?: ReactNode }) => (
  <header className="page-head">
    <div><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div>
    <div className="controls">{children}</div>
  </header>
);
