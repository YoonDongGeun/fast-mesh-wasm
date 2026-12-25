// How a tool hears of what changes around it while it is on.
import { describe, expect, it, vi } from "vitest";
import { watch } from "../src/editor-core/showcase-tool";

/** Tells all that listen when it begins to, as the scene's store does. */
function makeStore() {
  const listeners = new Set<() => void>();
  return {
    listeners,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    tell: () => [...listeners].forEach((listener) => listener()),
  };
}

describe("watch", () => {
  it("runs at a change of any of the stores, for as long as the tool is on", () => {
    const [a, b] = [makeStore(), makeStore()];
    const life = new AbortController();
    const run = vi.fn();
    watch(life.signal, [a, b], run);
    a.tell();
    b.tell();
    expect(run).toHaveBeenCalledTimes(2);
    life.abort();
    expect([a.listeners.size, b.listeners.size]).toEqual([0, 0]);
  });

  it("does not run for a tool that another listener of the same change has just closed", () => {
    const store = makeStore();
    const life = new AbortController();
    const run = vi.fn();
    store.subscribe(() => life.abort());
    watch(life.signal, [store], run);
    store.tell();
    expect(run).not.toHaveBeenCalled();
  });
});
