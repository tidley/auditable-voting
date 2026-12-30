// Fixed window, not debounce: sustained traffic must never postpone the next paint.
export function resultBatch(apply: () => Promise<void>, onError: (error: unknown) => void) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let pending = false;
  let closed = false;
  function schedule() {
    if (closed) return;
    pending = true;
    if (timer !== undefined || running) return;
    timer = setTimeout(async () => {
      timer = undefined;
      pending = false;
      running = true;
      try { await apply(); }
      catch (error) { if (!closed) onError(error); }
      finally {
        running = false;
        if (pending) schedule();
      }
    }, 200);
  }
  return { schedule, close() { closed = true; clearTimeout(timer); } };
}

export function mergeEvents<T extends { event: { id: string } }>(map: Map<string, T>, entries: T[]) {
  for (const entry of entries) {
    if (!map.has(entry.event.id)) map.set(entry.event.id, entry);
  }
}
