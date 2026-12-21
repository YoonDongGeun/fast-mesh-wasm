// The geodesic and path picks' viewport side (#252): while a pick is armed, a
// tap on the canvas (not a drag, not a pinch: the camera still orbits, pans
// and zooms) raycasts the engine's BVH for the picked mesh only, looking
// past the others, and queues the hit to land as a source or a path point
// (see `surface-path-actions.ts`).
import type { Scene } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEditor } from "../../../editor-core/react";
import { raycastVisibleSurface } from "../../../viewport/ux/surface-raycast";
import { useInputSlot } from "../../../viewport/ux/use-viewport-interaction";
import { queueSurfaceTap } from "./surface-path-actions";
import { type SurfacePathHost, surfacePathOf, useSurfacePath } from "./surface-paths";

/** Takes the canvas's taps while a geodesic or path pick is armed (via PointerRouter). */
export function useSurfacePickPointer(host: SurfacePathHost, store: SceneStore): void {
  const editor = useEditor();
  const armed = useSurfacePath(host, (s) => s.armed !== null);

  useInputSlot(
    editor.pointer.modal,
    "surfacePathPick",
    {
      id: "surface-path-pick",
      owner: "surfacePathPick",
      onTap(sample) {
        const s = surfacePathOf(host).getSnapshot();
        if (s.armed === null || s.mesh === null) {
          return false;
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return false;
        }
        const target = s.mesh;
        const hit = raycastVisibleSurface(
          store.scene as Scene | WorkerScene,
          ray.origin,
          ray.direction,
          (mesh) => mesh === target && (store.getSnapshot().meshes.get(mesh)?.desired.visible ?? true),
        );
        void queueSurfaceTap(host, store.scene, hit);
        return true;
      },
    },
    { active: armed, tapSlopPx: 4 },
  );
}
