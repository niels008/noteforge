// Lets parts of the UI written in React live inside the existing shell. The shell renders by replacing an
// area's children. A React view is mounted once into its own div; when the shell renders the same view again
// the same root is updated (so typing, open forms and timers survive a data reload), and it is unmounted when
// something else is shown, so its effects (timers, listeners) are cleaned up.

import type { ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";

export interface Slot {
  /** Shows `node` under `key`: the same key updates in place, another key mounts a fresh view. */
  show(key: string, node: ReactNode): HTMLElement;
  /** Unmounts the current view unless it has `keepKey`. */
  clear(keepKey?: string): void;
}

export function createSlot(): Slot {
  let current: { key: string; root: Root; host: HTMLElement } | null = null;
  const clear = (keepKey?: string) => {
    if (!current || current.key === keepKey) return;
    const { root } = current;
    current = null;
    root.unmount();
  };
  return {
    clear,
    show(key, node) {
      if (current?.key === key) { current.root.render(node); return current.host; }
      clear();
      const host = document.createElement("div");
      host.className = "react-page";
      const root = createRoot(host);
      current = { key, root, host };
      root.render(node);
      return host;
    },
  };
}

const pageSlot = createSlot();
export const reactPage = (key: string, node: ReactNode): HTMLElement => pageSlot.show(key, node);
export const unmountReact = (keepKey?: string): void => pageSlot.clear(keepKey);
