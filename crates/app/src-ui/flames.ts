// A small fire made of glowing particles: they rise, sway, shrink and cool from white-yellow through orange to dark red,
// and are drawn with additive blending so overlapping ones glow like real flames. Used by the lock page when the vault opens.

const PALETTE: [number, number, number][] = [[255, 248, 205], [255, 206, 72], [255, 134, 30], [224, 62, 26], [96, 22, 18]];

function sprites(): HTMLCanvasElement[] {
  return PALETTE.map(([r, g, b]) => {
    const c = document.createElement("canvas"); c.width = c.height = 64;
    const x = c.getContext("2d")!;
    const grad = x.createRadialGradient(32, 32, 0, 32, 32, 32);
    grad.addColorStop(0, `rgba(${r},${g},${b},1)`); grad.addColorStop(.3, `rgba(${r},${g},${b},.65)`); grad.addColorStop(.65, `rgba(${r},${g},${b},.18)`); grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
    x.fillStyle = grad; x.fillRect(0, 0, 64, 64);
    return c;
  });
}

interface P { x: number; y: number; vx: number; vy: number; size: number; life: number; age: number; seed: number }

export class Fire {
  private ps: P[] = [];
  private t = 0;
  private sp = sprites();
  private ctx: CanvasRenderingContext2D;
  /** `total` is how long the flames take to climb the page, in seconds. */
  /** `scale` sizes the flames (1 = the flames of a 600 px tall page; by default they follow the canvas height). */
  constructor(private canvas: HTMLCanvasElement, private total = .95, private scale?: number, private amount = 1) { this.ctx = canvas.getContext("2d")!; }

  private spawn(x: number, y: number, size: number, up: number) {
    this.ps.push({ x, y, vx: (Math.random() - .5) * 40, vy: -up * (.6 + Math.random() * .8), size: size * (.6 + Math.random() * .8), life: .45 + Math.random() * .5, age: 0, seed: Math.random() * 6.28 });
  }

  step(dt: number) {
    const W = this.canvas.width, H = this.canvas.height, k = this.scale ?? H / 600; // sizes and speeds follow the scale
    const dens = Math.min(1, W / 700) * this.amount; // a narrow canvas gets fewer particles
    this.t += dt;
    const p = Math.min(this.t / this.total, 1), ease = 1 - (1 - p) ** 2.2;
    // a wall of flames climbs from the bottom edge to the top, thicker as it rises
    const front = H * (1 - ease);
    const edge = (x: number) => front + k * (34 * Math.sin(x * .045 + this.t * 9) + 22 * Math.sin(x * .11 - this.t * 13)); // the ragged top: tongues that dance
    if (this.t < this.total + .1) for (let i = 0, n = Math.round((40 + 40 * ease) * dens); i < n; i++) { const x = Math.random() * W; this.spawn(x, edge(x) + Math.random() * Math.min(H - front, 110 * k), (12 + 16 * Math.random()) * k, 340 * k); }
    for (const q of this.ps) {
      q.age += dt;
      q.vx += Math.sin(this.t * 7 + q.seed) * 90 * k * dt; // sway
      q.x += q.vx * dt; q.y += q.vy * dt; q.vy *= 1 - .6 * dt;
    }
    this.ps = this.ps.filter((q) => q.age < q.life);
  }

  draw() {
    const { ctx, canvas } = this;
    ctx.globalCompositeOperation = "source-over"; ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.globalCompositeOperation = "lighter";
    for (const q of this.ps) {
      const a = q.age / q.life;
      const s = q.size * (1 - a * .45);
      ctx.globalAlpha = Math.min(1, (1 - a) ** 1.1 * 0.26 * Math.min(1, .5 + this.amount));
      ctx.drawImage(this.sp[Math.min(4, Math.min(4, (a < .12 ? 1 : 2) + Math.floor(a * 3)))], q.x - s * .8, q.y - s * 1.8, s * 1.6, s * 3.6); // taller than wide: a flame's tongue
    }
    ctx.globalAlpha = 1;
  }

  /** Runs the fire until `ms` milliseconds have passed (for screenshots and tests). */
  jump(ms: number) { for (let t = 0; t < ms; t += 16) this.step(.016); this.draw(); }

  /** Plays the fire live; calls `done` when it has burnt out. Returns a stop function. */
  play(done?: () => void): () => void {
    let last = performance.now(), raf = 0, stopped = false;
    const frame = (now: number) => {
      if (stopped) return;
      this.step(Math.min((now - last) / 1000, .05)); last = now; this.draw();
      if (this.t > this.total + .6 && this.ps.length === 0) { done?.(); return; }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { stopped = true; cancelAnimationFrame(raf); };
  }
}
