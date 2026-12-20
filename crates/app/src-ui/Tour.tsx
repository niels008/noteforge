// A short first-run tour: the window dims, one part is lit up, and a small card says what it is for.
// Starts once on a new computer (after unlocking and the permissions page), and again from Settings > Appearance.

import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { Button } from "./components/ui/button";
import { TOUR_STEPS, markTourSeen, tourSeen } from "./tourSteps";

export const startTour = (): void => { window.dispatchEvent(new CustomEvent("nf-tour")); };

interface Box { left: number; top: number; width: number; height: number }
const PAD = 6, CARD_W = 340;

function place(step: (typeof TOUR_STEPS)[number], box: Box | null): { card: { left: number; top: number } } {
  const W = window.innerWidth, H = window.innerHeight;
  if (!box) return { card: { left: (W - CARD_W) / 2, top: Math.max(24, H / 2 - 120) } };
  const left = step.side === "bottom" ? Math.min(Math.max(12, box.left + box.width / 2 - CARD_W / 2), W - CARD_W - 12) : Math.min(box.left + box.width + 16, W - CARD_W - 12);
  const top = step.side === "bottom" ? Math.min(box.top + box.height + 14, H - 220) : Math.min(Math.max(12, box.top - 8), H - 240);
  return { card: { left, top } };
}

export function TourHost() {
  const [open, setOpen] = useState(false);
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const step = TOUR_STEPS[i]!;

  // Starts by itself on a new computer (not in the browser preview, unless asked with ?tour), and on request.
  useEffect(() => {
    const begin = () => { setI(0); setOpen(true); };
    window.addEventListener("nf-tour", begin);
    const preview = !window.__TAURI__;
    if (preview ? location.search.includes("tour") : !tourSeen()) window.setTimeout(begin, 700);
    return () => window.removeEventListener("nf-tour", begin);
  }, []);

  const measure = useCallback(() => {
    const el = step.target ? document.querySelector<HTMLElement>(step.target) : null;
    if (!el) { setBox(null); return; }
    const r = el.getBoundingClientRect();
    setBox({ left: r.left - PAD, top: r.top - PAD, width: r.width + PAD * 2, height: r.height + PAD * 2 });
  }, [step]);
  useLayoutEffect(() => { if (open) measure(); }, [open, measure]);
  useEffect(() => { if (!open) return; window.addEventListener("resize", measure); return () => window.removeEventListener("resize", measure); }, [open, measure]);

  const close = useCallback(() => { markTourSeen(); setOpen(false); }, []);
  const go = useCallback((d: number) => { if (i + d >= TOUR_STEPS.length) close(); else setI(Math.max(0, i + d)); }, [i, close]);
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") { e.preventDefault(); close(); }
      else if (e.key === "ArrowRight") { e.preventDefault(); go(1); }
      else if (e.key === "ArrowLeft") { e.preventDefault(); go(-1); }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open, go, close]);

  if (!open) return null;
  const { card } = place(step, box);
  const last = i === TOUR_STEPS.length - 1;
  return (
    <div className="tour" role="presentation">
      {box ? <div className="tour-spot" style={box} aria-hidden="true" /> : <div className="tour-dim" aria-hidden="true" />}
      <section className="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" style={card}>
        <h2 id="tour-title">{step.title}</h2>
        <p>{step.text}</p>
        <div className="tour-foot">
          <span className="tour-dots" aria-label={`Step ${i + 1} of ${TOUR_STEPS.length}`}>
            {TOUR_STEPS.map((_, n) => <i key={n} className={n === i ? "on" : ""} />)}
          </span>
          <span className="tour-actions">
            {!last && <Button variant="ghost" size="sm" onClick={close}>Skip tour</Button>}
            {i > 0 && <Button variant="outline" size="sm" onClick={() => go(-1)}>Back</Button>}
            <Button key={i} size="sm" autoFocus onClick={() => go(1)}>{last ? "Start using Noteforge" : i === 0 ? "Show me around" : "Next"}</Button>
          </span>
        </div>
      </section>
    </div>
  );
}
