// Graph view: every note is a dot, every [[link]] a line. Hover to highlight a note's neighbours, click to open it.

import { useEffect, useRef, useState } from "react";
import { degrees, layout } from "./graphlayout";
import { openItem } from "./nav";
import { S } from "./store";
import { call } from "./ui";
import { PageHeader } from "./components/ui/page-header";

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim() || "#888";

export function GraphPage() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [info, setInfo] = useState("Loading…");
  const notes = S.notes; // a new array after every reload: redraw then

  useEffect(() => {
    const canvas = canvasRef.current, wrap = wrapRef.current;
    if (!canvas || !wrap) return;
    let cancelled = false;
    let off: (() => void) | undefined;

    call("graph").then(({ nodes, edges }) => {
      if (cancelled) return;
      if (!nodes.length) { setInfo("No notes yet."); return; }
      setInfo(`${nodes.length} note${nodes.length === 1 ? "" : "s"}, ${edges.length} link${edges.length === 1 ? "" : "s"}. Click a dot to open the note.`);

      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(320, wrap.clientWidth || 800), hgt = Math.max(260, wrap.clientHeight || 520);
      canvas.width = w * dpr; canvas.height = hgt * dpr;
      canvas.style.width = w + "px"; canvas.style.height = hgt + "px";
      const pts = layout(nodes, edges, w, hgt);
      const byId = new Map(pts.map((p) => [p.id, p]));
      const deg = degrees(nodes, edges);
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
      const move = (e: MouseEvent) => { const id = hit(e); if (id !== hover) { hover = id; canvas.style.cursor = id ? "pointer" : "default"; draw(); } };
      const leave = () => { hover = null; draw(); };
      const click = (e: MouseEvent) => { const id = hit(e); if (id) openItem("note", id); };
      canvas.addEventListener("mousemove", move);
      canvas.addEventListener("mouseleave", leave);
      canvas.addEventListener("click", click);
      off = () => { canvas.removeEventListener("mousemove", move); canvas.removeEventListener("mouseleave", leave); canvas.removeEventListener("click", click); };
      draw();
    }).catch((e) => { if (!cancelled) setInfo(String(e)); });

    return () => { cancelled = true; off?.(); };
  }, [notes]);

  return (
    <>
      <PageHeader title="Graph" sub="Your notes and how they link" />
      <div className="graph-wrap" ref={wrapRef}><canvas ref={canvasRef} className="graph-canvas" role="img" aria-label="Graph of notes and the links between them" /></div>
      <div className="muted graph-info">{info}</div>
    </>
  );
}
