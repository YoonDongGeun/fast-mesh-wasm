// Clicks on the canvas: a click on a mesh selects it (shift adds it), lands an
// armed inspect tool's pick or an armed brush-center pick; a tap on empty
// space clears the selection. Drags, orbits, pinches and presses a tool took
// are not clicks.
import { type ThreeEvent, useThree } from "@react-three/fiber";
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import type { AppState, InspectTool } from "../../app/state/app-state";
import { nextAnglePoints } from "../../features/inspect/ux/angle-measure";
import { pickVertex } from "../../features/inspect/ux/pick-vertex";
import { selectMesh } from "../../features/select/ux/selection";
import { localHitPoint } from "./surface-raycast";
import { isExtraFinger, tapSlop } from "./touch";
import { useViewportRuntime } from "./viewport-runtime";

/**
 * The viewport's selection clicks: `onPick` selects a clicked mesh, and
 * `onMissed` (the canvas's missed click) clears the selection on a tap on
 * empty space, which `downAt` (fed by `usePressTracker`) tells from a drag.
 */
export function useSelectionClicks(params: {
  app: AppState;
  select: (mesh: MeshHandle | null) => void;
  selection: MeshHandle | null;
  ownsPointer: boolean;
  preservesSelectionOnClick: boolean;
}): {
  downAt: RefObject<{ x: number; y: number } | null>;
  onMissed: (e: MouseEvent) => void;
  onPick: (mesh: MeshHandle, additive: boolean) => void;
} {
  const { app, select, selection, ownsPointer, preservesSelectionOnClick } = params;
  const runtime = useViewportRuntime();
  const downAt = useRef<{ x: number; y: number } | null>(null);
  const lastDragEnd = useRef(0);
  useEffect(() => {
    const onDrag = (dragging: boolean) => {
      if (!dragging) {
        lastDragEnd.current = Date.now();
      }
    };
    runtime.dragListeners.add(onDrag);
    return () => {
      runtime.dragListeners.delete(onDrag);
    };
  }, [runtime]);

  // A tap on empty space clears the selection; pointer-owning tools claim the
  // canvas, and gizmo drags and orbits are not taps. While an inspect tool is
  // armed (`preservesSelectionOnClick`) the selection stays put.
  const onMissed = useCallback(
    (e: MouseEvent) => {
      if (
        ownsPointer ||
        preservesSelectionOnClick ||
        runtime.dragging ||
        runtime.multiTouch ||
        runtime.pressTaken ||
        selection === null
      ) {
        return;
      }
      if (runtime.gizmo !== null && runtime.gizmo.axis !== null) {
        return;
      }
      if (Date.now() - lastDragEnd.current < 350) {
        return;
      }
      const down = downAt.current;
      if (down === null || Math.hypot(e.clientX - down.x, e.clientY - down.y) > tapSlop(runtime.pointerType, 6)) {
        return;
      }
      // Through clickMulti: a shift-click on nothing is ignored, like on a mesh.
      selectMesh(app, select, selection, null, e.shiftKey);
    },
    [app, select, selection, ownsPointer, preservesSelectionOnClick, runtime],
  );
  const onPick = useCallback(
    (mesh: MeshHandle, additive: boolean) => selectMesh(app, select, selection, mesh, additive),
    [app, select, selection],
  );
  return { downAt, onMissed, onPick };
}

/** Records canvas pointerdowns into `track`, so a missed click can tell a drag from a tap and a finger from a pinch. */
export function usePressTracker(track: { current: { x: number; y: number } | null }): void {
  const runtime = useViewportRuntime();
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    const el = gl.domElement;
    const onDown = (e: PointerEvent) => {
      runtime.pointerType = e.pointerType;
      runtime.multiTouch = isExtraFinger(e);
      if (!runtime.multiTouch) {
        runtime.pressTaken = false;
        track.current = e.button === 0 ? { x: e.clientX, y: e.clientY } : null;
      }
    };
    // Capture: before the tools' listeners, which may take this press.
    el.addEventListener("pointerdown", onDown, true);
    return () => el.removeEventListener("pointerdown", onDown, true);
  }, [gl, runtime, track]);
}

/**
 * A mesh's click: selects it, or lands an armed brush-center pick on it.
 * While an inspect tool is armed the ruler and query own the click and never
 * select. Not a click: the end of an orbit drag, a pinch's lift, a stroke's
 * release, or a press a tool took.
 */
export function useMeshClick(params: {
  app: AppState;
  mesh: MeshHandle;
  scene: Scene | WorkerScene;
  tool: InspectTool | null;
  picking: boolean;
  sculpted: boolean;
  suppressClick: boolean;
  onPick: (mesh: MeshHandle, additive: boolean) => void;
  onPickPoint: (mesh: MeshHandle, point: readonly [number, number, number]) => void;
}): (e: ThreeEvent<MouseEvent>) => void {
  const { app, mesh, scene, tool, picking, sculpted, suppressClick, onPick, onPickPoint } = params;
  const runtime = useViewportRuntime();
  return useCallback(
    (e: ThreeEvent<MouseEvent>) => {
      e.stopPropagation();
      // The end of an orbit drag that started on the mesh is not a click,
      // nor is a pinch's lift.
      if (e.delta > tapSlop(runtime.pointerType, 2) || runtime.multiTouch) {
        return;
      }
      // A stroke's release on the mesh is not a click either, nor on a mesh
      // behind it, which the sculpted mesh's missing handler lets the click reach.
      if (sculpted || suppressClick || runtime.pressTaken) {
        return;
      }
      // The inspect tools own the click while armed, and never select: the
      // ruler appends a world point (a third click restarts it), the query
      // records the snapped vertex, the angle appends a point (a fourth click
      // restarts it, #257). A hit on another mesh still lands.
      if (tool === "ruler" || tool === "query" || tool === "angle") {
        const { origin, direction } = e.ray;
        const at = app.getSnapshot();
        void Promise.resolve()
          .then(() =>
            pickVertex(scene, [origin.x, origin.y, origin.z], [direction.x, direction.y, direction.z]),
          )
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
              app.setObjectInfo({ angle: nextAnglePoints(app.getSnapshot().objectInfo.angle, picked.point) });
            } else {
              app.setInspectQuery({ mesh: picked.mesh, slot: picked.slot, point: picked.point });
            }
          })
          .catch(() => {
            // Removed meanwhile: the click is dropped.
          });
        return;
      }
      if (!picking) {
        onPick(mesh, e.nativeEvent.shiftKey);
        return;
      }
      // A pick click never selects: raycast and interpolate the hit in the
      // mesh's local positions, the frame the brush center is in. A hit on
      // another mesh (or nothing) leaves the pick armed.
      const { origin, direction } = e.ray;
      void Promise.resolve()
        .then(() => scene.raycast([origin.x, origin.y, origin.z], [direction.x, direction.y, direction.z]))
        .then((hit) => {
          if (hit === null || hit.mesh !== mesh) {
            return;
          }
          onPickPoint(mesh, localHitPoint(scene, hit));
        })
        .catch(() => {
          // Removed meanwhile: the pick stays armed.
        });
    },
    [mesh, onPick, picking, onPickPoint, scene, sculpted, suppressClick, tool, app, runtime],
  );
}
