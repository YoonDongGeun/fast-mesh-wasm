// Vertex picking for the ruler and the query (#110): the engine raycast
// snapped to the hit triangle's nearest corner and mapped into the world
// through the mesh's placement (scale-aware, #103).
import type { MeshHandle, Scene, Vec3 } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import type { AppState } from "../../../app/state/app-state";
import { nextAnglePoints } from "./angle-measure";
import { localVertex, snapSlot, worldFromMatrix } from "./inspect-tools";
import { objectInfoOf } from "./object-info-state";

/** The engine hit's snapped vertex in world coordinates. */
export interface VertexPick {
  mesh: MeshHandle;
  /** The vertex slot, for the coloring value. */
  slot: number;
  /** The vertex in world coordinates. */
  point: [number, number, number];
}

/**
 * Raycasts the engine (its BVH, never three's per-triangle raycast) and
 * snaps to the hit triangle's nearest vertex, mapped into the world
 * through the mesh's placement.
 */
export async function pickVertex(
  scene: Scene | WorkerScene,
  origin: readonly [number, number, number],
  direction: readonly [number, number, number],
): Promise<VertexPick | null> {
  const hit = await scene.raycast(origin, direction);
  if (hit === null) {
    return null;
  }
  try {
    const views = scene.views(hit.mesh);
    const k = snapSlot(hit.barycentric);
    const slot = views.indices()[3 * hit.triangle + k];
    const point = worldFromMatrix(scene.matrix4(hit.mesh), localVertex(views.positions(), slot));
    return { mesh: hit.mesh, slot, point };
  } catch {
    return null; // removed meanwhile
  }
}

/** Lands a ruler, angle, or vertex-query pick along an engine ray. */
export function landInspectVertexPick(
  app: AppState,
  scene: Scene | WorkerScene,
  tool: "ruler" | "query" | "angle",
  origin: Readonly<Vec3>,
  direction: Readonly<Vec3>,
): void {
  const at = app.getSnapshot();
  void Promise.resolve()
    .then(() => pickVertex(scene, origin, direction))
    .then((picked) => {
      if (picked === null) {
        return;
      }
      if (tool === "ruler") {
        const ruler = at.ruler;
        if (ruler === null || ruler.b !== null) {
          app.setRuler({ a: picked.point, b: null });
        } else {
          app.setRuler({ a: ruler.a, b: picked.point });
        }
      } else if (tool === "angle") {
        const oi = objectInfoOf(app);
        oi.set({ angle: nextAnglePoints(oi.getSnapshot().angle, picked.point) });
      } else {
        app.setInspectQuery({ mesh: picked.mesh, slot: picked.slot, point: picked.point });
      }
    })
    .catch(() => {
      // Removed meanwhile: the click is dropped.
    });
}
