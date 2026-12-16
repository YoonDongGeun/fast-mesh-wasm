// Ref-counted, token-based camera navigation lock.
// Replaces ad-hoc `orbit.enabled = false / true` toggling across tools so
// overlapping drags, tools, and gizmos never leave camera navigation stuck.
// Headless: no React, DOM, Three.js, or WebAssembly glue imports.
import { reportListenerError } from "../core.js";

/** Idempotent callback that releases a previously acquired navigation lock. */
export type ReleaseLock = () => void;

interface LockListenerEntry {
  readonly listener: (locked: boolean) => void;
  readonly cleanupSignal?: () => void;
}

/**
 * Coordinates exclusive/concurrent holds on viewport camera navigation.
 * Navigation stays locked while one or more tokens remain active.
 */
export class NavigationLock {
  readonly #locks = new Map<symbol, { readonly reason: string; readonly cleanupSignal?: () => void }>();
  readonly #listeners = new Set<LockListenerEntry>();
  #disposed = false;

  get locked(): boolean {
    return this.#locks.size > 0;
  }

  get lockCount(): number {
    return this.#locks.size;
  }

  get reasons(): readonly string[] {
    return [...this.#locks.values()].map((entry) => entry.reason);
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  /**
   * Acquires a lock token for `reason`. Navigation stays locked until the
   * returned release callback is called, `signal` aborts, or `dispose()` runs.
   */
  acquire(reason: string, signal?: AbortSignal): ReleaseLock {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    const token = Symbol(reason);
    const wasLocked = this.locked;

    const release = () => {
      const entry = this.#locks.get(token);
      if (entry === undefined) {
        return;
      }
      this.#locks.delete(token);
      entry.cleanupSignal?.();
      if (!this.locked) {
        this.#emit(false);
      }
    };

    const cleanupSignal = signal ? () => signal.removeEventListener("abort", release) : undefined;
    this.#locks.set(token, { reason, cleanupSignal });
    signal?.addEventListener("abort", release, { once: true });

    if (!wasLocked) {
      this.#emit(true);
    }
    return release;
  }

  /** Subscribes to transitions between unlocked (`false`) and locked (`true`). */
  onChange(listener: (locked: boolean) => void, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    const off = () => {
      this.#listeners.delete(entry);
      entry.cleanupSignal?.();
    };
    const entry: LockListenerEntry = {
      listener,
      cleanupSignal: signal ? () => signal.removeEventListener("abort", off) : undefined,
    };
    this.#listeners.add(entry);
    signal?.addEventListener("abort", off, { once: true });
    return off;
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    const wasLocked = this.locked;
    for (const entry of this.#locks.values()) {
      entry.cleanupSignal?.();
    }
    this.#locks.clear();
    if (wasLocked) {
      this.#emit(false);
    }
    for (const entry of [...this.#listeners]) {
      entry.cleanupSignal?.();
    }
    this.#listeners.clear();
  }

  #emit(locked: boolean): void {
    for (const entry of [...this.#listeners]) {
      try {
        entry.listener(locked);
      } catch (err) {
        reportListenerError(err);
      }
    }
  }
}
