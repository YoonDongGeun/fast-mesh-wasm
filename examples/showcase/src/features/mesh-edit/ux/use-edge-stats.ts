// The edges and triangles of a mesh, for the panel of the isotropic remesh.
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useState } from "react";
import { type EdgeStats, edgeStats } from "./isotropic-remesh";

const NONE: EdgeStats = { triangles: 0, meanEdge: 0, area: 0 };

/** How long the mesh must rest after a change before it is measured again, in ms. */
export const STATS_DELAY_MS = 150;

/** Measured again once the mesh rests: a stroke on a large one costs one pass, at its end. */
export function useEdgeStats(mesh: MeshHandle | null): EdgeStats {
  const { scene } = useScene();
  const [stats, setStats] = useState(NONE);
  useEffect(() => {
    if (mesh === null) {
      setStats(NONE);
      return;
    }
    const measure = () => {
      try {
        const views = scene.views(mesh);
        setStats(edgeStats(views.positions(), views.indices()));
      } catch {
        // The mesh is just being removed.
        setStats(NONE);
      }
    };
    measure();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = scene.onChanges((changes) => {
      if (changes.some((c) => c.mesh === mesh)) {
        clearTimeout(timer);
        timer = setTimeout(measure, STATS_DELAY_MS);
      }
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, [scene, mesh]);
  return stats;
}
