// A counter that goes up with every batch of scene changes, for components that
// read a mesh's buffers: after edits, undo and redo they read them again.
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useState } from "react";

export function useSceneRevision(store: SceneStore): number {
  const [revision, setRevision] = useState(0);
  useEffect(
    () =>
      store.scene.onChanges((changes) => {
        if (changes.length > 0) {
          setRevision((r) => r + 1);
        }
      }),
    [store],
  );
  return revision;
}
