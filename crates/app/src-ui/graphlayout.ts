// Force-directed layout for the graph view. Pure and deterministic: no randomness, so the same vault
// always draws the same picture. Nodes repel each other, links pull their ends together, and a weak
// pull to the centre keeps unconnected notes on screen.

/** A note in the graph: its id (unique) and the title shown next to the dot. */
export interface GraphNode { id: string; title: string }
/** A link between two node ids. */
export type GraphEdge = readonly [string, string];
/** A node with its computed position. */
export interface PlacedNode { id: string; title: string; x: number; y: number }

export function layout(nodes: readonly GraphNode[], edges: readonly GraphEdge[], width: number, height: number, iterations = 300): PlacedNode[] {
  const n = nodes.length;
  const pos = nodes.map((_, i) => {
    const a = (i / Math.max(n, 1)) * Math.PI * 2;
    const r = Math.min(width, height) * 0.3;
    return { x: width / 2 + Math.cos(a) * r, y: height / 2 + Math.sin(a) * r, vx: 0, vy: 0 };
  });
  const index = new Map<string, number>(nodes.map((node, i): [string, number] => [node.id, i]));
  const links = edges
    .map(([a, b]) => [index.get(a), index.get(b)] as const)
    .filter((l): l is readonly [number, number] => l[0] !== undefined && l[1] !== undefined && l[0] !== l[1]);
  const ideal = Math.max(40, Math.min(110, Math.sqrt((width * height) / Math.max(n, 1)) * 0.6));
  const pad = 24;

  for (let step = 0; step < iterations; step++) {
    const cool = 1 - step / iterations;
    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        let dx = pos[i].x - pos[j].x, dy = pos[i].y - pos[j].y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = (i - j) * 0.1; dy = 0.1; d2 = dx * dx + dy * dy; } // exactly on top of each other
        const d = Math.sqrt(d2);
        const f = (ideal * ideal) / d2; // repulsion
        pos[i].vx += (dx / d) * f; pos[i].vy += (dy / d) * f;
        pos[j].vx -= (dx / d) * f; pos[j].vy -= (dy / d) * f;
      }
    }
    for (const [a, b] of links) {
      const dx = pos[b].x - pos[a].x, dy = pos[b].y - pos[a].y;
      const d = Math.sqrt(dx * dx + dy * dy) || 1;
      const f = (d - ideal) * 0.08; // spring
      pos[a].vx += (dx / d) * f; pos[a].vy += (dy / d) * f;
      pos[b].vx -= (dx / d) * f; pos[b].vy -= (dy / d) * f;
    }
    for (const p of pos) {
      p.vx += (width / 2 - p.x) * 0.01; p.vy += (height / 2 - p.y) * 0.01;
      const speed = Math.hypot(p.vx, p.vy) || 1;
      const cap = Math.min(speed, 12 * cool + 0.5);
      p.x += (p.vx / speed) * cap; p.y += (p.vy / speed) * cap;
      p.x = Math.min(width - pad, Math.max(pad, p.x));
      p.y = Math.min(height - pad, Math.max(pad, p.y));
      p.vx *= 0.5; p.vy *= 0.5;
    }
  }
  return nodes.map((node, i) => ({ id: node.id, title: node.title, x: pos[i].x, y: pos[i].y }));
}

// How many links each note has, for sizing the dots.
export function degrees(nodes: readonly GraphNode[], edges: readonly GraphEdge[]): Map<string, number> {
  const d = new Map<string, number>(nodes.map((n): [string, number] => [n.id, 0]));
  for (const [a, b] of edges) {
    const da = d.get(a);
    if (da !== undefined) d.set(a, da + 1);
    const db = d.get(b);
    if (db !== undefined) d.set(b, db + 1);
  }
  return d;
}
