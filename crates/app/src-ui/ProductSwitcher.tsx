// The product context: a chip in the top bar next to the vault. Choosing a product focuses the whole window on it
// (its notes, tasks, Ask and Product page); "All products" shows everything again.

import { useEffect, useState, useSyncExternalStore } from "react";
import type { Product } from "./bindings/Product";
import { call, ask, toast } from "./ui";
import { S, subscribe, reload } from "./store";
import { openSettings } from "./settingsIndex";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "./components/ui/dropdown-menu";
import { cn } from "./components/ui/cn";

/** White text on each of these is at least 4.5:1, in both themes. */
export const PRODUCT_COLORS: Record<string, string> = {
  blue: "#2f55b8", green: "#1f7a45", amber: "#9a5208", red: "#b3363f", purple: "#7a43c2", teal: "#0d7274", pink: "#b0366f", slate: "#4a5568",
};

/** Two letters for the monogram: the first letters of the first two words, or the first two letters of one word. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  const t = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? "?").slice(0, 2);
  return t.toUpperCase();
}

export function Monogram({ product, size = 20 }: { product: Pick<Product, "name" | "color">; size?: number }) {
  return (
    <span aria-hidden="true" className="inline-grid shrink-0 place-items-center rounded-md font-bold text-white" style={{ width: size, height: size, fontSize: Math.round(size * 0.46), background: PRODUCT_COLORS[product.color] ?? PRODUCT_COLORS.slate }}>
      {initials(product.name)}
    </span>
  );
}

let version = 0;
subscribe(() => { version++; });
const useStore = () => useSyncExternalStore((cb) => subscribe(() => cb()), () => version, () => 0);

export async function chooseProduct(id: string | null): Promise<void> {
  try {
    S.products = await call("products_set_active", { id });
    await reload();
  } catch (e) { toast(String(e), true); }
}

export async function addProduct(): Promise<void> {
  const name = await ask({ title: "New product", text: "A notebook and a tag are created for it. Notes you add while it is selected are filed there.", value: "", ok: "Create product" });
  if (!name) return;
  try {
    S.products = await call("products_create", { name, about: "" });
    await reload();
    toast(`${name} created and selected`);
  } catch (e) { toast(String(e), true); }
}

export function ProductSwitcher() {
  useStore();
  const [, setTick] = useState(0);
  useEffect(() => { void call("products_status").then((p) => { S.products = p; setTick((n) => n + 1); }).catch(() => {}); }, []);
  const { products, active } = S.products;
  const current = products.find((p) => p.id === active) ?? null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="product-chip" aria-label={current ? `Product: ${current.name}. Change product` : "All products. Choose a product"} title="The product you are working on: it focuses notes, tasks, Ask and Product">
          {current ? <Monogram product={current} /> : <span aria-hidden="true" className="product-all">◇</span>}
          <span className="product-name">{current ? current.name : "All products"}</span>
          <span aria-hidden="true" className="product-caret">▾</span>
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-60">
        {products.map((p) => (
          <DropdownMenuItem key={p.id} onSelect={() => void chooseProduct(p.id)} className={cn("gap-2", p.id === active && "font-semibold")}>
            <Monogram product={p} /><span className="grow truncate">{p.name}</span>{p.id === active && <span aria-hidden="true">✓</span>}
          </DropdownMenuItem>
        ))}
        {products.length > 0 && <DropdownMenuItem onSelect={() => void chooseProduct(null)} className={cn("gap-2", !current && "font-semibold")}><span aria-hidden="true" className="product-all">◇</span><span className="grow">All products</span>{!current && <span aria-hidden="true">✓</span>}</DropdownMenuItem>}
        <div role="separator" className="my-1 h-px bg-border" />
        <DropdownMenuItem onSelect={() => void addProduct()}>New product…</DropdownMenuItem>
        {products.length > 0 && <DropdownMenuItem onSelect={() => openSettings("products")}>Manage products…</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
