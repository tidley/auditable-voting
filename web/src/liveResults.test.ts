import { describe, expect, it, vi } from "vitest";
import { resultBatch, mergeEvents } from "./liveResults";

describe("results feed", () => {
  it("coalesces a burst, drains again after an in-flight update and cancels on teardown", async () => {
    vi.useFakeTimers();
    try {
      let done!: () => void;
      const render = vi.fn(() => new Promise<void>((resolve) => { done = resolve; }));
      const batch = resultBatch(render, (error) => { throw error; });
      for (let i = 0; i < 1000; i++) batch.schedule();
      await vi.advanceTimersByTimeAsync(300);
      expect(render).toHaveBeenCalledTimes(1);
      batch.schedule();
      await vi.advanceTimersByTimeAsync(1000);
      expect(render).toHaveBeenCalledTimes(1);
      done();
      await vi.advanceTimersByTimeAsync(300);
      expect(render).toHaveBeenCalledTimes(2);
      batch.schedule();
      batch.close();
      done();
      await vi.advanceTimersByTimeAsync(300);
      expect(render).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
  it("merges a stale recovery page without losing later WebSocket arrivals", () => {
    const entries = new Map();
    const burst = Array.from({ length: 1000 }, (_, i) => ({ event: { id: String(i) } }));
    mergeEvents(entries, burst.slice(500));
    mergeEvents(entries, burst.slice(0, 700));
    expect(entries.size).toBe(1000);
    expect(entries.get("999")).toBe(burst[999]);
  });
});
