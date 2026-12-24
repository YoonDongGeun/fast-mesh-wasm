// The placement picks' viewport side (#256): while a pick is armed, a tap
// on the canvas (not a drag, not a pinch) raycasts the engine's BVH for the
// armed mesh only, looking past the others, and lands the hit: its world
// point and its face's outward world normal. The last click of a pick sets
// the new placement (one edit) and disarms it.
import type { MeshHandle, RayHit, Scene, Vec3 } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useRef } from "react";
import type { Editor } from "../../../editor-core";
import { raycastVisibleSurface } from "../../../viewport/ux/surface-raycast";
import { useInputSlot } from "../../../viewport/ux/use-viewport-interaction";
import { placeMesh, worldTriangleNormal } from "./placement-helpers";
import {
  addPlacementHit,
  PICK_LABELS,
  pickReport,
  placementForPick,
  placementToolOf,
  usePlacementTool,
} from "./placement-picks";

/**
 * Lands an engine hit on the armed pick: adds it while more clicks are
 * needed, and sets the placement on the last one. A hit on another mesh, or
 * with nothing armed, does nothing.
 */
export function landPlacementHit(editor: Editor, hit: Pick<RayHit, "mesh" | "triangle" | "point">): void {
  const { document, runner, store } = editor;
  const pt = placementToolOf(editor);
  const pick = pt.getSnapshot().pick;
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
    pt.set({ pick: next });
    return;
  }
  const label = PICK_LABELS[pick.kind];
  const onError = (e: unknown) =>
    pt.set({ pick: null, report: { text: e instanceof Error ? e.message : String(e), error: true } });
  runner.runSync({ label, detail: document.itemOf(pick.mesh)?.name, onError }, (ctx) => {
    const placed = placeMesh(store, pick.mesh, (mesh) => placementForPick(mesh, next));
    if (placed === null) {
      ctx.markNoOp();
    }
    pt.set({ pick: null, report: { text: placed === null ? "Already in place" : pickReport(next), error: false } });
  });
}

/** Takes the canvas's taps while a placement pick is armed (via PointerRouter). */
export function usePlacementPickPointer(editor: Editor): void {
  const { store } = editor;
  const armed = usePlacementTool(editor, (s) => s.pick !== null);
  const busyRef = useRef(false);

  useInputSlot(
    editor.pointer.modal,
    "placementPick",
    {
      id: "placement-pick",
      owner: "placementPick",
      onTap(sample) {
        if (busyRef.current) {
          return true;
        }
        const pick = placementToolOf(editor).getSnapshot().pick;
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
              landPlacementHit(editor, hit);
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
