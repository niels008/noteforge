// Graph view: every note is a dot, every [[link]] a line.

import type { GraphView } from "./api";
import { degrees, layout } from "./graphlayout";
import { openItem } from "./nav";
import { pageHeader } from "./tasks";
import { call, h } from "./ui";

/** A note placed on the canvas by the layout. */
interface GraphPoint { id: string; title: string; x: number; y: number }

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";

export function graphPage(): (HTMLElement)[] {
  const canvas = h("canvas", { class: "graph-canvas", role: "img", "aria-label": "Graph of notes and the links between them" });
  const info = h("div", { class: "muted graph-info" }, "Loading…");
  const wrap = h("div", { class: "graph-wrap" }, canvas);
  start(canvas, wrap, info);
  return [pageHeader("Graph", "Your notes and how they link"), wrap, info];
}

async function start(canvas: HTMLCanvasElement, wrap: HTMLElement, info: HTMLElement): Promise<void> {
  let data: GraphView;
  try { data = await call("graph"); } catch (e) { info.textContent = String(e); return; }
  if (!canvas.isConnected) return; // the user already left the page
  const { nodes, edges } = data;
  info.textContent = `${nodes.length} note${nodes.length === 1 ? "" : "s"}, ${edges.length} link${edges.length === 1 ? "" : "s"}. Click a dot to open the note.`;
  if (!nodes.length) { info.textContent = "No notes yet."; return; }

  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(320, wrap.clientWidth || 800), hgt = Math.max(260, wrap.clientHeight || 520);
  canvas.width = w * dpr; canvas.height = hgt * dpr;
  canvas.style.width = w + "px"; canvas.style.height = hgt + "px";
  const pts: GraphPoint[] = layout(nodes, edges, w, hgt);
  const byId = new Map(pts.map((p): [string, GraphPoint] => [p.id, p]));
  const deg: Map<string, number> = degrees(nodes, edges);
  const radius = (id: string) => 5 + Math.min(10, (deg.get(id) || 0) * 1.6);
  let hover: string | null = null;

  const draw = () => {
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, hgt);
    const near = new Set<string>();
    if (hover) { near.add(hover); for (const [a, b] of edges) { if (a === hover) near.add(b); if (b === hover) near.add(a); } }
    ctx.lineWidth = 1.2;
    for (const [a, b] of edges) {
      const p = byId.get(a), q = byId.get(b);
      if (!p || !q) continue;
      ctx.strokeStyle = hover && (a === hover || b === hover) ? css("--accent") : css("--line");
      ctx.globalAlpha = hover && a !== hover && b !== hover ? 0.35 : 1;
      ctx.beginPath(); ctx.moveTo(p.x, p.y); ctx.lineTo(q.x, q.y); ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.font = "12px -apple-system, Helvetica, Arial, sans-serif";
    ctx.textAlign = "center";
    for (const p of pts) {
      const lit = !hover || near.has(p.id);
      ctx.globalAlpha = lit ? 1 : 0.3;
      ctx.fillStyle = p.id === hover ? css("--accent") : (deg.get(p.id) ? css("--text") : css("--muted"));
      ctx.beginPath(); ctx.arc(p.x, p.y, radius(p.id), 0, Math.PI * 2); ctx.fill();
      if (lit && (pts.length <= 40 || p.id === hover || (deg.get(p.id) || 0) >= 3)) {
        ctx.fillStyle = css("--text");
        ctx.fillText(p.title.length > 26 ? p.title.slice(0, 25) + "…" : p.title, p.x, p.y + radius(p.id) + 14);
      }
    }
    ctx.globalAlpha = 1;
  };
  const hit = (e: MouseEvent): string | null => {
    const r = canvas.getBoundingClientRect();
    const x = e.clientX - r.left, y = e.clientY - r.top;
    let best: string | null = null, bestD = 1e9;
    for (const p of pts) { const d = Math.hypot(p.x - x, p.y - y); if (d <= radius(p.id) + 6 && d < bestD) { best = p.id; bestD = d; } }
    return best;
  };
  canvas.addEventListener("mousemove", (e) => { const id = hit(e); if (id !== hover) { hover = id; canvas.style.cursor = id ? "pointer" : "default"; draw(); } });
  canvas.addEventListener("mouseleave", () => { hover = null; draw(); });
  canvas.addEventListener("click", (e) => { const id = hit(e); if (id) openItem("note", id); });
  draw();
}
