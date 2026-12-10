// Minimal framework-agnostic external store base for `useSyncExternalStore`.
// Keeps each showcase state domain (`SceneState`, `ViewState`, `WorkspaceState`,
// `ToolState`) isolated so changes in one domain never wake subscribers of another.
import { useSyncExternalStore } from "react";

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

/** Subscribes a React component to a selected slice of any `ReadableStore`. */
export function useStoreSlice<T, S>(store: ReadableStore<T>, select: (snap: T) => S): S {
  const getSlice = () => select(store.getSnapshot());
  return useSyncExternalStore(store.subscribe, getSlice, getSlice);
}
