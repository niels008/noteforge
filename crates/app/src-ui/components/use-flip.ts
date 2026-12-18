import { useLayoutEffect, useRef, type RefObject } from "react";
import { motionReduced } from "../motion";

/** Makes cards glide to their new place when a list or board changes (the FLIP technique), and gives a card that has just
 *  moved into a column marked data-status="done" a short "completed" highlight. Cards are found by their data-id. */
export function useFlip(root: RefObject<HTMLElement | null>) {
  const prev = useRef(new Map<string, { r: DOMRect; col: string }>());
  useLayoutEffect(() => {
    const el = root.current;
    if (!el) return;
    const reduced = motionReduced();
    const next = new Map<string, { r: DOMRect; col: string }>();
    el.querySelectorAll<HTMLElement>("[data-id]").forEach((c) => {
      const id = c.dataset.id ?? "";
      const r = c.getBoundingClientRect();
      const col = c.closest<HTMLElement>("[data-status]")?.dataset.status ?? "";
      next.set(id, { r, col });
      const p = prev.current.get(id);
      if (!p || reduced) return;
      const dx = p.r.left - r.left, dy = p.r.top - r.top;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) c.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { duration: 280, easing: "cubic-bezier(.2, .7, .2, 1)" });
      if (col === "done" && p.col && p.col !== "done") {
        c.classList.add("just-done");
        setTimeout(() => c.classList.remove("just-done"), 1100);
      }
    });
    prev.current = next;
  });
}
