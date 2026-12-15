// The landmark picks' viewport side (#253): while the align panel picks
// landmark pairs, a tap on the canvas (not a drag, not a pinch) raycasts the
// engine's BVH for the mesh the next point belongs on (the moving mesh, then
// the fixed one), looking past the others, and adds the hit in that mesh's
// local frame.
import type { MeshHandle, RayHit, Scene } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useRef } from "react";
import type { AppState } from "../../../app/state/app-state";
import { localHitPoint, raycastVisibleSurface } from "../../../viewport/ux/surface-raycast";
import { useViewportInteraction } from "../../../viewport/ux/use-viewport-interaction";
import { alignToolOf, useAlignTool } from "./align-state";
import { addLandmark, type LandmarkSet, nextLandmarkSide } from "./align-tools";

/** The mesh the next landmark click lands on. */
export function landmarkTarget(set: LandmarkSet): MeshHandle {
  return nextLandmarkSide(set) === "moving" ? set.moving : set.fixed;
}

/**
 * Lands an engine hit on the landmark pairs: adds its local point when it is
 * on the mesh the next point belongs on. Any other hit, or a hit while not
 * picking, does nothing.
 */
export function landLandmarkHit(
  app: AppState,
  store: SceneStore,
  hit: Pick<RayHit, "mesh" | "triangle" | "barycentric">,
): void {
  const align = alignToolOf(app);
  const set = align.getSnapshot().landmarks;
  if (set === null || !set.picking || hit.mesh !== landmarkTarget(set)) {
    return;
  }
  let local: readonly [number, number, number];
  try {
    local = localHitPoint(store.scene as Scene | WorkerScene, hit);
  } catch {
    return; // removed meanwhile
  }
  align.set({ landmarks: addLandmark(set, local) });
}

/** Takes the canvas's taps while landmark pairs are being picked (via PointerRouter). */
export function useLandmarkPickPointer(app: AppState, store: SceneStore): void {
  const armed = useAlignTool(app, (s) => s.landmarks?.picking === true);
  const busyRef = useRef(false);

  useViewportInteraction(
    {
      id: "align-landmark-pick",
      layer: "modal",
      owner: "alignLandmarkPick",
      onTap(sample) {
        if (busyRef.current) {
          return true;
        }
        const set = alignToolOf(app).getSnapshot().landmarks;
        if (set === null || !set.picking) {
          return false;
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return false;
        }
        const target = landmarkTarget(set);
        busyRef.current = true;
        void raycastVisibleSurface(
          store.scene as Scene | WorkerScene,
          ray.origin,
          ray.direction,
          (mesh) => mesh === target && (store.getSnapshot().meshes.get(mesh)?.desired.visible ?? true),
        )
          .then((hit) => {
            if (hit !== null) {
              landLandmarkHit(app, store, hit);
            }
          })
          .catch(() => {
            // Removed meanwhile: the click is dropped.
          })
          .finally(() => {
            busyRef.current = false;
          });
        return true;
      },
    },
    { active: armed, tapSlopPx: 4 },
  );
}
