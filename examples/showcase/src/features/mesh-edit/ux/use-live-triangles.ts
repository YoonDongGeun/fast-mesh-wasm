// How many triangles a mesh has now, for a panel that says so.
import type { MeshHandle } from "fast-mesh-wasm";
import { useScene } from "fast-mesh-wasm/react";
import { useEffect, useState } from "react";
import { trianglesOf } from "../../../engine/ops/live-triangles";

/** 0 without a mesh. Counted again when its triangles change, which moving it does not. */
export function useLiveTriangles(mesh: MeshHandle | null): number {
  const { scene } = useScene();
  const [triangles, setTriangles] = useState(0);
  useEffect(() => {
    if (mesh === null) {
      setTriangles(0);
      return;
    }
    const count = () => {
      try {
        setTriangles(trianglesOf(scene, mesh));
      } catch {
        // The mesh is just being removed.
      }
    };
    count();
    return scene.onChanges((changes) => {
      if (changes.some((c) => c.mesh === mesh && c.indices.length > 0)) {
        count();
      }
    });
  }, [scene, mesh]);
  return triangles;
}
