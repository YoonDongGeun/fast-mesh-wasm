// Dragging the section gizmo's handle ball (#110): the pointer ray meets a
// drag plane through the handle that faces the camera while it contains
// the section normal, and the hit's travel along the normal moves the
// plane. Engine commits through the store are throttled; the app state
// (and so the drawing) follows every move.
// Routed through `editor.pointer.handles` (`"sectionDrag"` slot): capture automatically
// locks camera navigation via `NavigationLock`.
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useEditor } from "../../../editor-core/react";
import type { EditorTools } from "../../../editor-core/state/editor-tools";
import { dragPlaneNormal, planeHit } from "../../ct/ux/slice-drag";
import { useInputSlot } from "../../../viewport/ux/use-viewport-interaction";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import { normalTravel } from "./inspect-tools";

type SectionDragToolStatePort = Pick<EditorTools, "getSnapshot" | "setInspectSection">;
export type SectionDragHost =
  | { readonly toolState: SectionDragToolStatePort }
  | { readonly tools: SectionDragToolStatePort };

/** The drawn gizmo the drag reads: its group (for visibility) and the handle ball it grabs. */
export interface SectionGizmoTarget {
  group: THREE.Group;
  handle: THREE.Mesh;
}

/**
 * Handles presses on the section gizmo's handle ball and moves the section
 * plane along its normal while held. Hovering the handle shows a grab cursor;
 * pointer capture locks camera navigation automatically via `NavigationLock`.
 */
export function useSectionDrag(
  host: SectionDragHost,
  store: SceneStore,
  camera: THREE.Camera,
  gl: THREE.WebGLRenderer,
  gizmo: SectionGizmoTarget,
): void {
  const editor = useEditor();
  const toolState = (): SectionDragToolStatePort => ("toolState" in host ? host.toolState : host.tools);
  const runtime = useViewportRuntime();
  const casterRef = useRef(new THREE.Raycaster());
  const dragRef = useRef<{
    grab: [number, number, number];
    planePoint: [number, number, number];
    planeNormal: [number, number, number];
    origin0: [number, number, number];
    normal: [number, number, number];
    lastCommit: number;
  } | null>(null);

  const commit = (origin: [number, number, number], normal: [number, number, number], force: boolean) => {
    const ts = toolState();
    const cur = ts.getSnapshot().inspectSection;
    if (cur === null) {
      return;
    }
    const d = dragRef.current;
    const now = performance.now();
    if (!force && d !== null && now - d.lastCommit < 80) {
      return;
    }
    if (d !== null) {
      d.lastCommit = now;
    }
    try {
      store.setSection(cur.handle, { plane: { origin: [...origin], normal: [...normal] } });
    } catch {
      // Removed meanwhile: the gizmo cleans up.
    }
    ts.setInspectSection({ handle: cur.handle, plane: { origin: [...origin], normal: [...normal] } });
  };

  const endDrag = (commitLast: boolean) => {
    const d = dragRef.current;
    if (d === null) {
      return;
    }
    if (commitLast) {
      const cur = toolState().getSnapshot().inspectSection;
      if (cur !== null) {
        commit(
          [...cur.plane.origin] as [number, number, number],
          [...cur.plane.normal] as [number, number, number],
          true,
        );
      }
    }
    dragRef.current = null;
    gl.domElement.style.cursor = "";
    runtime.setDragging(false);
  };

  useEffect(() => {
    return () => {
      endDrag(false);
    };
  }, []);

  useInputSlot(editor.pointer.handles, "sectionDrag", {
    id: "section-plane-handle",
    onPointer(sample, ctx) {
      const canvas = gl.domElement;
      const caster = casterRef.current;

      if (sample.phase === "down") {
        const snap = toolState().getSnapshot();
        const cur = snap.inspectSection;
        if (sample.button !== 0 || sample.isExtraFinger || dragRef.current !== null || cur === null) {
          return "pass";
        }
        if (snap.sculpt !== null || snap.brushPick !== null || !gizmo.group.visible) {
          return "pass";
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return "pass";
        }
        caster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
        caster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
        if (caster.intersectObject(gizmo.handle, false).length === 0) {
          return "pass";
        }
        const normal = new THREE.Vector3(cur.plane.normal[0], cur.plane.normal[1], cur.plane.normal[2]);
        const seen = camera.getWorldDirection(new THREE.Vector3());
        const dp = dragPlaneNormal([normal.x, normal.y, normal.z], [seen.x, seen.y, seen.z]);
        if (dp === null) {
          return "pass";
        }
        const center = gizmo.handle.getWorldPosition(new THREE.Vector3());
        const grab = planeHit(ray.origin, ray.direction, [center.x, center.y, center.z], dp);
        if (grab === null) {
          return "pass";
        }
        dragRef.current = {
          grab,
          planePoint: [center.x, center.y, center.z],
          planeNormal: dp,
          origin0: [...cur.plane.origin],
          normal: [cur.plane.normal[0], cur.plane.normal[1], cur.plane.normal[2]],
          lastCommit: 0,
        };
        runtime.setDragging(true);
        canvas.style.cursor = "grabbing";
        return "capture";
      }

      if (sample.phase === "move") {
        const d = dragRef.current;
        if (ctx.isCaptured && d !== null) {
          const ray = sample.ray?.();
          if (ray === null || ray === undefined) {
            return "consume";
          }
          const now = planeHit(ray.origin, ray.direction, d.planePoint, d.planeNormal);
          if (now === null) {
            return "consume";
          }
          const t = normalTravel(d.grab, now, d.normal);
          commit(
            [d.origin0[0] + d.normal[0] * t, d.origin0[1] + d.normal[1] * t, d.origin0[2] + d.normal[2] * t],
            d.normal,
            false,
          );
          return "consume";
        }
        if ((sample.buttons ?? 0) !== 0 || runtime.dragging) {
          return "pass";
        }
        const cur = toolState().getSnapshot().inspectSection;
        if (cur === null || !gizmo.group.visible) {
          return "pass";
        }
        const ray = sample.ray?.();
        if (ray !== null && ray !== undefined) {
          caster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
          caster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
          canvas.style.cursor = caster.intersectObject(gizmo.handle, false).length === 0 ? "" : "grab";
        }
        return "pass";
      }

      if (sample.phase === "up" && ctx.isCaptured) {
        endDrag(true);
        return "consume";
      }

      if (sample.phase === "cancel" && ctx.isCaptured) {
        endDrag(false);
        return "consume";
      }

      if (sample.phase === "leave" && dragRef.current === null) {
        canvas.style.cursor = "";
      }
      return "pass";
    },
    onCaptureLost() {
      endDrag(false);
    },
  });
}
