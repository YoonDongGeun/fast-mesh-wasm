// The print-prep viewport tool (#236): while Drain Hole or Place Stamp is
// armed, hovering raycasts the visible, unlocked meshes (never the scene
// stamp itself) and stands the preview on the surface, and a tap (not a
// drag, not a pinch) punches the hole or places the stamp there, one op at
// a time. Routed through `editor.pointer.modal` (`"printPrep"` slot, `owner: "wave6PrintPrep"`).
import type { MeshHandle, Scene, Vec3 } from "fast-mesh-wasm";
import type { PointerRay } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEffect, useRef } from "react";
import { useDocument, useEditor } from "../../../editor-core/react";
import type { Wave6PrintPrepState } from "../../../editor-core/state/types";
import { useInputSlot } from "../../../viewport/ux/use-viewport-interaction";
import { executeDrainHoleAtHit, executePlaceStampAtHit, getPlaceAlignToNormal } from "./print-prep-ops";
import { computeHitPointAndWorldNormal, orientationFromSurfaceNormal } from "./surface-orientation";

/** The viewport's surface raycast: the first hit on a mesh `accept` takes, past the others. */
export type SurfaceRaycast = (
  scene: Scene | WorkerScene,
  origin: readonly [number, number, number],
  direction: readonly [number, number, number],
  accept: (mesh: MeshHandle) => boolean,
) => Promise<{ mesh: MeshHandle; triangle: number; point: Readonly<Vec3> } | null>;

/** How the preview stands on the surface for the armed tool. */
export interface PrintPrepPreviewPose {
  position: Vec3;
  quaternion: [number, number, number, number];
  /** A drain hole (ring, bore and normal); otherwise a stamp (ring, normal and in-plane axes). */
  drain: boolean;
  /** The hole's radius, or the stamp's footprint radius. */
  ringRadius: number;
  /** The bore's depth (drain holes only). */
  depth: number;
  /** The normal line's length. */
  normalLength: number;
  /** The in-plane axis lines' length (stamps only). */
  axisLength: number;
  /** The stamp's uniform scale (1 for drain holes): a text stamp's outline is drawn at it. */
  stampScale: number;
}

/** The preview the tool drives: shown at a pose, or hidden. */
export interface PrintPrepPreviewTarget {
  show(pose: PrintPrepPreviewPose): void;
  hide(): void;
}

/**
 * The preview pose at a surface `point` with outward `normal`: a stamp
 * stands upright (+Z) when it does not align to the normal, and spins by
 * its twist; sizes follow the drain or place parameters.
 */
export function printPrepPreviewPose(
  prep: Wave6PrintPrepState,
  point: Vec3,
  normal: Vec3,
  alignToNormal: boolean,
): PrintPrepPreviewPose {
  const tool = prep.activeTool;
  const effectiveNormal: Vec3 = tool === "placeStamp" && !alignToNormal ? [0, 0, 1] : normal;
  const twistRad = tool === "placeStamp" ? (prep.placeParams.twistDeg * Math.PI) / 180 : 0;
  const orient = orientationFromSurfaceNormal(effectiveNormal, twistRad);
  if (tool === "drainHole") {
    const radius = Math.max(0.25, prep.drainParams.diameter * 0.5);
    return {
      position: point,
      quaternion: orient.quaternion,
      drain: true,
      ringRadius: radius,
      depth: Math.max(1, prep.drainParams.depth),
      normalLength: Math.max(2, radius * 1.5),
      axisLength: 0,
      stampScale: 1,
    };
  }
  const scale = Math.max(0.25, prep.placeParams.uniformScale);
  const ringR = 2 * scale;
  return {
    position: point,
    quaternion: orient.quaternion,
    drain: false,
    ringRadius: ringR,
    depth: 0,
    normalLength: Math.max(2.5, ringR * 1.25),
    axisLength: ringR * 0.85,
    stampScale: Math.max(0.01, prep.placeParams.uniformScale),
  };
}

export function usePrintPrepPointerTool(args: {
  store: SceneStore;
  printPrep: Wave6PrintPrepState;
  /** Whether a viewport tool (drain hole, place stamp) is armed. */
  active: boolean;
  /** Stable for the layer's lifetime. */
  preview: PrintPrepPreviewTarget;
  raycast: SurfaceRaycast;
}): void {
  const { store, printPrep, active, preview, raycast } = args;
  const editor = useEditor();
  const items = useDocument((s) => s.items);
  const busyRef = useRef(false);
  const printPrepRef = useRef(printPrep);
  printPrepRef.current = printPrep;
  const itemsRef = useRef(items);
  itemsRef.current = items;

  useEffect(() => {
    if (!active) {
      preview.hide();
    }
    return () => {
      preview.hide();
    };
  }, [active, preview]);

  const raycastAlong = async (ray: PointerRay) => {
    const curItems = itemsRef.current;
    const prep = printPrepRef.current;
    const itemsByMesh = new Map<MeshHandle, (typeof curItems)[number]>();
    for (const item of curItems) {
      itemsByMesh.set(item.mesh, item);
    }
    const excludeStampId =
      prep.activeTool === "placeStamp" && prep.placeParams.stampSource === "sceneMesh"
        ? prep.placeParams.stampMeshId
        : null;

    const meshStates = store.getSnapshot().meshes;
    const hit = await raycast(store.scene as Scene | WorkerScene, ray.origin, ray.direction, (mesh) => {
      const item = itemsByMesh.get(mesh);
      if (!item || item.locked || (meshStates.get(mesh)?.desired.visible ?? true) === false) {
        return false;
      }
      if (excludeStampId !== null && item.id === excludeStampId) {
        return false;
      }
      return true;
    });
    if (hit === null) {
      return null;
    }
    const resolved = computeHitPointAndWorldNormal(store.scene, hit);
    if (resolved === null) {
      return null;
    }
    const item = itemsByMesh.get(hit.mesh) ?? null;
    return { mesh: hit.mesh, item, point: resolved.point, normal: resolved.normal };
  };

  useInputSlot(
    editor.pointer.modal,
    "printPrep",
    {
      id: "print-prep-tool",
      owner: "wave6PrintPrep",
      onPointer(sample) {
        if (sample.phase === "leave") {
          preview.hide();
          return "pass";
        }
        if (sample.phase === "move") {
          if (sample.isExtraFinger || (sample.buttons ?? 0) !== 0) {
            preview.hide();
            return "pass";
          }
          const ray = sample.ray?.();
          if (ray === null || ray === undefined) {
            preview.hide();
            return "pass";
          }
          void raycastAlong(ray).then((res) => {
            if (res === null) {
              preview.hide();
              return;
            }
            preview.show(printPrepPreviewPose(printPrepRef.current, res.point, res.normal, getPlaceAlignToNormal(editor)));
          });
        }
        return "pass";
      },
      onTap(sample) {
        if (busyRef.current) {
          return true;
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return false;
        }
        busyRef.current = true;
        void (async () => {
          try {
            const res = await raycastAlong(ray);
            if (res === null) {
              return;
            }
            const prep = printPrepRef.current;
            if (prep.activeTool === "drainHole") {
              await executeDrainHoleAtHit({
                store,
                app: editor.document,
                target: res.mesh,
                targetName: res.item?.name,
                hitPoint: res.point,
                hitNormal: res.normal,
                drainParams: prep.drainParams,
                through: prep.drainParams.depth <= 0,
              });
            } else if (prep.activeTool === "placeStamp") {
              await executePlaceStampAtHit({
                store,
                app: editor.document,
                target: res.mesh,
                targetName: res.item?.name,
                hitPoint: res.point,
                hitNormal: res.normal,
                placeParams: prep.placeParams,
                alignToNormal: getPlaceAlignToNormal(editor),
              });
            }
          } catch (err) {
            console.error("Print prep viewport tool action failed:", err);
          } finally {
            busyRef.current = false;
          }
        })();
        return true;
      },
    },
    { active, tapSlopPx: 4 },
  );
}
