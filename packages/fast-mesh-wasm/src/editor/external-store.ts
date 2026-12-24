// A small store that any view can follow: a snapshot, and who wants to hear of
// the next one. Made for React's `useSyncExternalStore`, but knows no React.
// Zero React, DOM, Three.js, or WebAssembly glue imports.
import { reportListenerError } from "../core.js";

/** What a view needs of a store: the present state, and to hear when it changes. */
export interface ReadableStore<T> {
  getSnapshot: () => T;
  subscribe: (listener: () => void) => () => void;
}

/** State that only its owner changes, a part at a time, with one notification each. */
export class ExternalStore<T extends object> implements ReadableStore<T> {
  #snap: T;
  readonly #listeners = new Set<() => void>();

  constructor(initial: T) {
    this.#snap = initial;
  }

  getSnapshot = (): T => this.#snap;

  subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  };

  /** Replaces these values and tells the listeners; one that throws keeps none of the others from hearing. */
  protected patch(update: Partial<T>): void {
    this.#snap = { ...this.#snap, ...update };
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (err) {
        reportListenerError(err);
      }
    }
  }
}
