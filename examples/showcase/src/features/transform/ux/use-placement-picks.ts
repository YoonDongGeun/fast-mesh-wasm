// The placement picks' viewport side (#256): while a pick is armed, a tap
// on the canvas (not a drag, not a pinch) raycasts the engine's BVH for the
// armed mesh only, looking past the others, and lands the hit: its world
// point and its face's outward world normal. The last click of a pick sets
// the new placement (one undo step) and disarms it.
import type { MeshHandle, RayHit, Scene, Vec3 } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useRef } from "react";
import { type AppState, useToolState } from "../../../app/state/app-state";
import { raycastVisibleSurface } from "../../../viewport/ux/surface-raycast";
import { useViewportInteraction } from "../../../viewport/ux/use-viewport-interaction";
import { placeMesh, worldTriangleNormal } from "./placement-helpers";
import { addPlacementHit, placementForPick, pickReport } from "./placement-picks";

/**
 * Lands an engine hit on the armed pick: adds it while more clicks are
 * needed, and sets the placement on the last one. A hit on another mesh, or
 * with nothing armed, does nothing.
 */
export function landPlacementHit(
  app: AppState,
  store: SceneStore,
  hit: Pick<RayHit, "mesh" | "triangle" | "point">,
): void {
  const pick = app.getSnapshot().placementTool.pick;
  if (pick === null || hit.mesh !== pick.mesh) {
    return;
  }
  let normal: Vec3 | null = null;
  try {
    normal = worldTriangleNormal(store.scene, hit.mesh, hit.triangle);
  } catch {
    return; // removed meanwhile
  }
  const { pick: next, complete } = addPlacementHit(pick, { point: [hit.point[0], hit.point[1], hit.point[2]], normal });
  if (!complete) {
    app.setPlacementTool({ pick: next });
    return;
  }
  try {
    const placed = placeMesh(store, pick.mesh, (mesh) => placementForPick(mesh, next));
    app.setPlacementTool({ pick: null, report: { text: placed === null ? "Already in place" : pickReport(next), error: false } });
  } catch (e) {
    app.setPlacementTool({ pick: null, report: { text: e instanceof Error ? e.message : String(e), error: true } });
  }
}

/** Takes the canvas's taps while a placement pick is armed (via PointerRouter). */
export function usePlacementPickPointer(app: AppState, store: SceneStore): void {
  const armed = useToolState(app.tools, (s) => s.placementTool.pick !== null);
  const busyRef = useRef(false);

  useViewportInteraction(
    {
      id: "placement-pick",
      layer: "modal",
      owner: "placementPick",
      onTap(sample) {
        if (busyRef.current) {
          return true;
        }
        const pick = app.getSnapshot().placementTool.pick;
        if (pick === null) {
          return false;
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return false;
        }
        const target: MeshHandle = pick.mesh;
        busyRef.current = true;
        void raycastVisibleSurface(
          store.scene as Scene | WorkerScene,
          ray.origin,
          ray.direction,
          (mesh) => mesh === target && (store.getSnapshot().meshes.get(mesh)?.desired.visible ?? true),
        )
          .then((hit) => {
            if (hit !== null) {
              landPlacementHit(app, store, hit);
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
