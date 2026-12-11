import { useCallback, useEffect, useRef } from "react";

/**
 * Debounced saving of typed text. `schedule()` saves after `ms` of quiet; `flush()` saves now. A pending
 * save is flushed when the component goes away (for example when you open another item), so typing is never lost.
 */
export function useAutosave(save: () => void | Promise<void>, ms = 400) {
  const latest = useRef(save);
  latest.current = save;
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pending = useRef(false);
  const flush = useCallback(() => { clearTimeout(timer.current); if (pending.current) { pending.current = false; void latest.current(); } }, []);
  const schedule = useCallback(() => { pending.current = true; clearTimeout(timer.current); timer.current = setTimeout(flush, ms); }, [flush, ms]);
  useEffect(() => flush, [flush]);
  return { schedule, flush };
}
