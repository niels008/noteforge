// Who asked for what: one row per idea, one column per customer, so a product owner sees at a glance where the proof is strong.

import type { PoIdea } from "./bindings/PoIdea";
import { Badge } from "./components/ui/badge";
import { overview, saidText } from "./research";
import type { Product } from "./bindings/Product";
import { Monogram } from "./ProductSwitcher";

const LEVEL = { strong: "Strong", some: "Some", thin: "Thin" } as const;
const TREND = { rising: "Rising", steady: "Steady", fading: "Fading", unknown: "" } as const;
const short = (s: string) => (s.length > 14 ? s.slice(0, 13) + "…" : s);

/** `productOf` adds a Product column (the roll-up across products). */
export function ResearchOverview({ ideas, onOpen, productOf }: { ideas: PoIdea[]; onOpen: (i: PoIdea) => void; productOf?: Map<PoIdea, Product> }) {
  const now = Date.now();
  const o = overview(ideas, now);
  if (ideas.length === 0) return <div className="text-sm text-muted-foreground">No ideas to show yet. Press “Find ideas” first.</div>;
  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-xl border border-border bg-card">
        <table className="w-full border-collapse text-sm">
          <caption className="sr-only">Which customers asked for which feature idea</caption>
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th scope="col" className="min-w-52 px-4 py-3 font-medium">Idea</th>
              {productOf && <th scope="col" className="px-2 py-3 font-medium">Product</th>}
              {o.customers.map((c) => <th key={c} scope="col" className="px-2 py-3 text-center font-medium" title={c}>{short(c)}</th>)}
              <th scope="col" className="px-2 py-3 text-center font-medium" title="Calls with no customer, or from customers not shown">Others</th>
              <th scope="col" className="px-2 py-3 font-medium">Proof</th>
              <th scope="col" className="px-2 py-3 font-medium" title="Whether people described a problem or asked for a specific capability">Said as</th>
              <th scope="col" className="px-4 py-3 font-medium">Trend</th>
            </tr>
          </thead>
          <tbody>
            {o.rows.map((r) => (
              <tr key={r.idea.title} className="border-b border-border last:border-b-0 hover:bg-muted/40">
                <th scope="row" className="px-4 py-3 text-left font-medium">
                  <button type="button" className="cursor-pointer border-0 bg-transparent p-0 text-left text-sm font-medium text-foreground underline-offset-2 hover:underline" onClick={() => onOpen(r.idea)}>{r.idea.title}</button>
                  {r.idea.docs.length > 0 && <span className="ml-2 text-xs font-normal text-muted-foreground" title={r.idea.docs.map((d) => d.title).join(", ")}>In Confluence</span>}
                </th>
                {productOf && <td className="px-2 py-3">{(() => { const p = productOf.get(r.idea); return p ? <span className="inline-flex items-center gap-1.5 whitespace-nowrap"><Monogram product={p} size={18} />{p.name}</span> : null; })()}</td>}
                {r.asked.map((yes, k) => (
                  <td key={k} className="px-2 py-3 text-center">
                    {yes ? <><span aria-hidden="true" className="inline-block size-3 rounded-full bg-primary align-middle" /><span className="sr-only">{o.customers[k]} asked</span></> : <span className="text-muted-foreground"><span aria-hidden="true">–</span><span className="sr-only">not raised by {o.customers[k]}</span></span>}
                  </td>
                ))}
                <td className="px-2 py-3 text-center text-muted-foreground">{r.others > 0 ? r.others : "–"}</td>
                <td className="px-2 py-3"><Badge variant={r.strength.level === "strong" ? "green" : r.strength.level === "some" ? "amber" : undefined}>{LEVEL[r.strength.level]}</Badge></td>
                <td className="px-2 py-3 text-muted-foreground">{saidText(r.strength) || "–"}</td>
                <td className="px-4 py-3 text-muted-foreground">{TREND[r.strength.trend]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="m-0 text-xs text-muted-foreground">A filled dot means that customer raised the idea in a call or note. {o.hiddenCustomers > 0 ? `${o.hiddenCustomers} more customer${o.hiddenCustomers === 1 ? " is" : "s are"} counted under Others. ` : ""}Select an idea to see the quotes.</p>
    </div>
  );
}
