// Temporary Tasks 3-9 re-export bridge -> editor-core/state/external-store.
// Keeps local `useStoreSlice` to avoid creating a type SCC through `editor-core/react.tsx`.
// Deleted in Task 10.
import { useSyncExternalStore } from "react";
import { ExternalStore, type ReadableStore } from "../../editor-core/state/external-store";

export { ExternalStore, type ReadableStore };

export function useStoreSlice<T, S>(store: ReadableStore<T>, select: (snap: T) => S): S {
  const getSlice = () => select(store.getSnapshot());
  return useSyncExternalStore(store.subscribe, getSlice, getSlice);
}
