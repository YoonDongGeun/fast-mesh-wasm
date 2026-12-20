// Dragging the MPR slice quads through the main scene by their corner
// balls: the pointer handling that turns a press on a ball and the pull
// after it into slice steps on the linked MPR state.
// Routed through `PointerRouter` (`layer: "handle"`): capture automatically
// locks camera navigation via `NavigationLock`.
import { useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useEditor } from "../../../editor-core/react";
import type { VolumePayload } from "../../../io/protocol";
import { useViewportInteraction } from "../../../viewport/ux/use-viewport-interaction";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import type { SceneSliceQuads } from "../ui/SceneSlices";
import { clampSlice, dragPlaneNormal, planeHit, sliceSteps } from "./slice-drag";
import type { SliceAxis } from "./volume-slice";

type SliceDragState = {
  axis: SliceAxis;
  volumeId: string;
  index0: number;
  grab: [number, number, number];
  planePoint: [number, number, number];
  planeNormal: [number, number, number];
  /** The quad normal towards higher slices (world). */
  along: [number, number, number];
  spacing: number;
  count: number;
};

/**
 * Drags the slice `quads` by their corner balls: a press on one grabs the
 * stack, and pulling it moves the slice (the linked MPR state, so every
 * slice view follows). Camera navigation locks automatically on capture.
 */
export function useSliceDrag(quads: SceneSliceQuads, payload: VolumePayload | null, active: boolean): void {
  const { toolState } = useEditor();
  const runtime = useViewportRuntime();
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;
  const activeRef = useRef(active);
  activeRef.current = active;
  const casterRef = useRef(new THREE.Raycaster());
  const dragRef = useRef<SliceDragState | null>(null);

  const endDrag = (): void => {
    if (dragRef.current === null) {
      return;
    }
    dragRef.current = null;
    gl.domElement.style.cursor = "";
  };

  useEffect(() => {
    return () => {
      endDrag();
    };
  }, []);

  useViewportInteraction({
    id: "ct-slice-handle",
    layer: "handle",
    priority: 5,
    onPointer(sample, ctx) {
      const canvas = gl.domElement;
      const caster = casterRef.current;

      if (sample.phase === "down") {
        if (sample.button !== 0 || sample.isExtraFinger || dragRef.current !== null) {
          return "pass";
        }
        const snap = toolState.getSnapshot();
        if (snap.sculpt !== null || snap.brushPick !== null) {
          return "pass";
        }
        const curPayload = payloadRef.current;
        const mpr = snap.volumeMpr;
        if (!activeRef.current || curPayload === null || mpr === null || !quads.group.visible) {
          return "pass";
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return "pass";
        }
        caster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
        caster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
        const hits = caster.intersectObjects(
          quads.handles.map((h) => h.object),
          false,
        );
        if (hits.length === 0) {
          return "pass";
        }
        const axis = (hits[0].object.userData.sliceAxis ?? null) as SliceAxis | null;
        const quad = axis === null ? null : quads.quadMesh(axis);
        if (axis === null || quad === null) {
          return "pass";
        }
        const normal = quad.getWorldDirection(new THREE.Vector3());
        const seen = camera.getWorldDirection(new THREE.Vector3());
        const plane = dragPlaneNormal([normal.x, normal.y, normal.z], [seen.x, seen.y, seen.z]);
        if (plane === null) {
          return "pass";
        }
        const center = hits[0].object.getWorldPosition(new THREE.Vector3());
        const grab = planeHit(ray.origin, ray.direction, [center.x, center.y, center.z], plane);
        if (grab === null) {
          return "pass";
        }
        const sign = quads.axisSign(axis, normal);
        const spacing =
          axis === "axial" ? curPayload.spacing[2] : axis === "coronal" ? curPayload.spacing[1] : curPayload.spacing[0];
        const count = axis === "axial" ? curPayload.slices : axis === "coronal" ? curPayload.rows : curPayload.columns;
        dragRef.current = {
          axis,
          volumeId: mpr.volumeId,
          index0: mpr.slices[axis],
          grab,
          planePoint: [center.x, center.y, center.z],
          planeNormal: plane,
          along: [sign * normal.x, sign * normal.y, sign * normal.z],
          spacing,
          count,
        };
        canvas.style.cursor = "grabbing";
        return "capture";
      }

      if (sample.phase === "move") {
        const drag = dragRef.current;
        if (ctx.isCaptured && drag !== null) {
          const ray = sample.ray?.();
          if (ray === null || ray === undefined) {
            return "consume";
          }
          const now = planeHit(ray.origin, ray.direction, drag.planePoint, drag.planeNormal);
          if (now === null) {
            return "consume";
          }
          const index = clampSlice(drag.index0 + sliceSteps(drag.grab, now, drag.along, drag.spacing), drag.count);
          const cur = toolState.getSnapshot().volumeMpr;
          if (cur !== null && cur.volumeId === drag.volumeId && cur.slices[drag.axis] !== index) {
            toolState.setVolumeMpr({ ...cur, slices: { ...cur.slices, [drag.axis]: index } });
          }
          return "consume";
        }
        if ((sample.buttons ?? 0) !== 0 || runtime.dragging) {
          return "pass";
        }
        const snap = toolState.getSnapshot();
        if (snap.sculpt !== null || snap.brushPick !== null || !activeRef.current || !quads.group.visible) {
          return "pass";
        }
        const ray = sample.ray?.();
        if (ray !== null && ray !== undefined) {
          caster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
          caster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
          const hits = caster.intersectObjects(
            quads.handles.map((h) => h.object),
            false,
          );
          canvas.style.cursor = hits.length === 0 ? "" : "grab";
        }
        return "pass";
      }

      if ((sample.phase === "up" || sample.phase === "cancel") && ctx.isCaptured) {
        endDrag();
        return "consume";
      }

      if (sample.phase === "leave" && dragRef.current === null) {
        canvas.style.cursor = "";
      }
      return "pass";
    },
    onCaptureLost() {
      endDrag();
    },
  });
}
