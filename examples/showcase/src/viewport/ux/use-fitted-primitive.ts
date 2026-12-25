// The primitive that was fitted to a mesh, for the panel and what is drawn of
// it: they follow the mesh, gizmo drags included.
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useMemo, useState } from "react";
import { useDocument } from "../../editor-core/react";
import { fitAt, type PrimitiveFit } from "../../shared/domain/primitive-fit";

/** The fit where its mesh is now; `null` without one. */
export function useFittedPrimitive(store: SceneStore): PrimitiveFit | null {
  const fit = useDocument((s) => s.metrology.fittedPrimitive);
  const [moves, setMoves] = useState(0);
  useEffect(() => {
    if (fit === null) {
      return;
    }
    return store.scene.onChanges((changes) => {
      if (changes.some((c) => c.mesh === fit.mesh && c.placementChanged)) {
        setMoves((n) => n + 1);
      }
    });
  }, [store, fit]);
  return useMemo(() => {
    const isThere = fit !== null && store.getSnapshot().meshes.has(fit.mesh);
    return isThere ? fitAt(fit, store.scene.matrix4(fit.mesh)) : null;
  }, [store, fit, moves]);
}
