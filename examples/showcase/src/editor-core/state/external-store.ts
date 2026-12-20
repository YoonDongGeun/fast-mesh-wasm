// Minimal framework-agnostic external store base for `useSyncExternalStore`.
// Keeps each showcase state domain (`EditorDocument`, `EditorView`, `EditorWorkspace`,
// `EditorTools`) isolated so changes in one domain never wake subscribers of another.
// Zero React, DOM, or Three.js imports; React binding `useStoreSlice` lives in `editor-core/react.tsx`.

export interface ReadableStore<T> {
  getSnapshot: () => T;
  subscribe: (listener: () => void) => () => void;
}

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

  protected patch(update: Partial<T>): void {
    this.#snap = { ...this.#snap, ...update };
    for (const listener of this.#listeners) {
      listener();
    }
  }
}
