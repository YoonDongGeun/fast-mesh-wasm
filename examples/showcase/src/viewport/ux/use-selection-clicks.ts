// Clicks on the canvas: a click on a mesh selects it (shift adds it), lands an
// armed inspect tool's pick or an armed brush-center pick; a tap on empty
// space clears the selection. Drags, orbits, pinches and presses a tool took
// are not clicks.
//
// Primary path (`useViewportSelectionTap`): routes taps through `editor.pointer`
// (`PointerRouter`) and raycasts via the engine's BVH (`raycastVisibleSurface` /
// `pickVertex`), eliminating Three.js per-triangle `Mesh.raycast` on clicks.
// Legacy `useSelectionClicks` / `useMeshClick` remain exported for standalone
// tests outside `<EditorProvider>`.
import { type ThreeEvent, useThree } from "@react-three/fiber";
import type { MeshHandle, Scene, Vec3 } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { type RefObject, useCallback, useEffect, useRef } from "react";
import type { AppState, InspectTool } from "../../app/state/app-state";
import { useOptionalEditor } from "../../editor-core/react";
import { nextAnglePoints } from "../../features/inspect/ux/angle-measure";
import { pickVertex } from "../../features/inspect/ux/pick-vertex";
import { selectMesh } from "../../features/select/ux/selection";
import { localHitPoint, raycastVisibleSurface } from "./surface-raycast";
import { isExtraFinger, tapSlop } from "./touch";
import { useViewportRuntime } from "./viewport-runtime";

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
        app.setObjectInfo({ angle: nextAnglePoints(app.getSnapshot().objectInfo.angle, picked.point) });
      } else {
        app.setInspectQuery({ mesh: picked.mesh, slot: picked.slot, point: picked.point });
      }
    })
    .catch(() => {
      // Removed meanwhile: the click is dropped.
    });
}

/**
 * Registers BVH-backed viewport tap handlers on `editor.pointer`:
 * - `brush-center-pick` (`modal`, owner `"brushPick"`)
 * - `inspect-surface-pick` (`modal`, owner `"inspect"` when ruler/angle/query armed)
 * - `viewport-selection-tap` (`default`: select hit mesh or clear selection on empty tap)
 */
export function useViewportSelectionTap(params: {
  app: AppState;
  store: SceneStore;
  scene: Scene | WorkerScene;
  select: (mesh: MeshHandle | null) => void;
  volumeMesh: MeshHandle | null;
  ownsPointer: boolean;
  preservesSelectionOnClick: boolean;
}): void {
  const { app, store, scene, select, volumeMesh, ownsPointer, preservesSelectionOnClick } = params;
  const editor = useOptionalEditor();
  const runtime = useViewportRuntime();
  const lastDragEndRef = useRef(0);

  const stateRef = useRef({
    select,
    volumeMesh,
    ownsPointer,
    preservesSelectionOnClick,
  });
  stateRef.current = {
    select,
    volumeMesh,
    ownsPointer,
    preservesSelectionOnClick,
  };

  useEffect(() => {
    const onDrag = (dragging: boolean) => {
      if (!dragging) {
        lastDragEndRef.current = Date.now();
      }
    };
    runtime.dragListeners.add(onDrag);
    return () => {
      runtime.dragListeners.delete(onDrag);
    };
  }, [runtime]);

  useEffect(() => {
    if (editor === null) {
      return;
    }

    const isSurfaceVisible = (mesh: MeshHandle): boolean => {
      if (mesh === stateRef.current.volumeMesh) {
        return false;
      }
      return store.getSnapshot().meshes.get(mesh)?.desired.visible ?? true;
    };

    const offBrushPick = editor.pointer.register({
      id: "brush-center-pick",
      layer: "modal",
      owner: "brushPick",
      enabled: () => {
        const bp = app.getSnapshot().brushPick;
        return bp !== null && bp.point === null && !runtime.dragging && !runtime.multiTouch;
      },
      onTap(sample) {
        const bp = app.getSnapshot().brushPick;
        if (bp === null || bp.point !== null) {
          return false;
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return true;
        }
        const target = bp.mesh;
        void raycastVisibleSurface(scene, ray.origin, ray.direction, isSurfaceVisible)
          .then((hit) => {
            if (hit === null || hit.mesh !== target) {
              return;
            }
            const pt = localHitPoint(scene, hit);
            app.setBrushPick({ mesh: target, point: [pt[0], pt[1], pt[2]] });
          })
          .catch(() => {
            // Removed meanwhile: pick stays armed.
          });
        return true;
      },
    });

    const offInspectPick = editor.pointer.register({
      id: "inspect-surface-pick",
      layer: "modal",
      owner: "inspect",
      enabled: () => {
        const t = app.getSnapshot().inspectTool;
        return (t === "ruler" || t === "query" || t === "angle") && !runtime.dragging && !runtime.multiTouch;
      },
      onTap(sample) {
        const tool = app.getSnapshot().inspectTool;
        if (tool !== "ruler" && tool !== "query" && tool !== "angle") {
          return false;
        }
        if (runtime.pressTaken) {
          return true;
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return true;
        }
        landInspectVertexPick(app, scene, tool, ray.origin, ray.direction);
        return true;
      },
    });

    const offSelection = editor.pointer.register({
      id: "viewport-selection-tap",
      layer: "default",
      onTap(sample) {
        const cur = stateRef.current;
        if (
          cur.ownsPointer ||
          runtime.dragging ||
          runtime.multiTouch ||
          runtime.pressTaken ||
          (runtime.gizmo !== null && runtime.gizmo.axis !== null) ||
          Date.now() - lastDragEndRef.current < 350
        ) {
          return false;
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return false;
        }
        const additive = sample.shiftKey;
        const preserveOnMiss = cur.preservesSelectionOnClick;
        void raycastVisibleSurface(scene, ray.origin, ray.direction, isSurfaceVisible)
          .then((hit) => {
            const currentSelection = store.getSnapshot().selection;
            if (hit !== null) {
              // Only select meshes listed in AppState.items.
              if (app.getSnapshot().items.some((i) => i.mesh === hit.mesh)) {
                selectMesh(app, stateRef.current.select, currentSelection, hit.mesh, additive);
              }
              return;
            }
            if (!preserveOnMiss && currentSelection !== null) {
              selectMesh(app, stateRef.current.select, currentSelection, null, additive);
            }
          })
          .catch(() => {
            // Scene changed meanwhile: drop click safely.
          });
        return true;
      },
    });

    return () => {
      offSelection();
      offInspectPick();
      offBrushPick();
    };
  }, [app, editor, runtime, scene, store]);
}

/**
 * The viewport's selection clicks (standalone fallback outside `<EditorProvider>`):
 * `onPick` selects a clicked mesh, and `onMissed` (the canvas's missed click)
 * clears the selection on a tap on empty space, which `downAt` (fed by
 * `usePressTracker`) tells from a drag.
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
 * A mesh's click (standalone fallback / isolated component tests): selects it,
 * or lands an armed brush-center pick on it. While an inspect tool is armed the
 * ruler and query own the click and never select.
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
      if (tool === "ruler" || tool === "query" || tool === "angle") {
        const { origin, direction } = e.ray;
        landInspectVertexPick(app, scene, tool, [origin.x, origin.y, origin.z], [direction.x, direction.y, direction.z]);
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
