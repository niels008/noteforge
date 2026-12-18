// A small popup menu (list of actions) for the editor widgets. Closes on Escape, on a click elsewhere and after an action.

import { icon } from "./icons";

export interface PopItem { label: string; icon?: string; danger?: boolean; disabled?: boolean; run(): void }

export function popMenu(anchor: HTMLElement, items: PopItem[], onClose?: () => void): () => void {
  const root = document.createElement("div");
  root.className = "cm-blockmenu cm-popmenu";
  root.setAttribute("role", "menu");
  let active = 0;
  const rows: HTMLButtonElement[] = [];
  const close = () => { root.remove(); document.removeEventListener("pointerdown", away, true); onClose?.(); };
  const away = (e: PointerEvent) => { if (!root.contains(e.target as Node)) close(); };
  const paint = () => rows.forEach((r, i) => r.classList.toggle("active", i === active));
  items.forEach((it, i) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "cm-blockmenu-item" + (it.danger ? " danger" : "");
    row.disabled = !!it.disabled;
    row.setAttribute("role", "menuitem");
    if (it.icon) row.append(icon(it.icon));
    const label = document.createElement("span");
    label.textContent = it.label;
    row.append(label);
    row.addEventListener("mousedown", (e) => e.preventDefault());
    row.addEventListener("mousemove", () => { active = i; paint(); });
    row.addEventListener("click", () => { close(); it.run(); });
    rows.push(row);
  });
  const list = document.createElement("div");
  list.className = "cm-blockmenu-list";
  list.append(...rows);
  root.append(list);
  root.addEventListener("keydown", (e) => {
    const n = rows.length;
    const step = (d: number) => { for (let k = 1; k <= n; k++) { const j = (active + d * k + n * k) % n; if (!rows[j]?.disabled) { active = j; break; } } paint(); };
    if (e.key === "Escape") { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); step(1); }
    else if (e.key === "ArrowUp") { e.preventDefault(); step(-1); }
    else if (e.key === "Enter") { e.preventDefault(); const r = rows[active]; if (r && !r.disabled) r.click(); }
  });
  document.body.append(root);
  root.tabIndex = -1;
  const r = anchor.getBoundingClientRect();
  const w = root.offsetWidth, h = root.offsetHeight;
  root.style.width = "220px";
  root.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - w - 8))}px`;
  root.style.top = `${r.bottom + h + 8 > window.innerHeight ? Math.max(8, r.top - h - 4) : r.bottom + 4}px`;
  active = Math.max(0, rows.findIndex((x) => !x.disabled));
  paint();
  document.addEventListener("pointerdown", away, true);
  root.focus();
  return close;
}
