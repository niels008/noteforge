import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAutosave } from "./use-autosave";

// The hook's timing logic is what matters, so it is exercised through a minimal harness.
function harness(save: () => void) {
  let api!: ReturnType<typeof useAutosave>;
  renderToString(createElement(() => { api = useAutosave(save, 400); return null; }));
  return api;
}

describe("useAutosave", () => {
  afterEach(() => vi.useRealTimers());

  it("saves once after the quiet period, however many times it is scheduled", () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const a = harness(save);
    a.schedule(); a.schedule(); a.schedule();
    vi.advanceTimersByTime(399);
    expect(save).not.toHaveBeenCalled();
    vi.advanceTimersByTime(2);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("flush saves immediately and only if something is pending", () => {
    vi.useFakeTimers();
    const save = vi.fn();
    const a = harness(save);
    a.flush();
    expect(save).not.toHaveBeenCalled();
    a.schedule(); a.flush(); a.flush();
    expect(save).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(save).toHaveBeenCalledTimes(1);
  });
});
