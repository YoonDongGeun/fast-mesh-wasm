// Dragging the section plane by its handle ball (#110): the pointer's ray
// meets a plane through the handle that faces the camera while it contains the
// section's normal, and how far it goes along the normal moves the section.
// While the handle is held (the `"sectionDrag"` slot of `editor.pointer.handles`)
// the camera stays where it is.
import type { SectionPlane, Vec3 } from "fast-mesh-wasm";
import type { PointerRay } from "fast-mesh-wasm/editor";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { useEditor } from "../../../editor-core/react";
import { toolViewport } from "../../../editor-core/showcase-tool";
import { useInputSlot } from "../../../viewport/ux/use-viewport-interaction";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import { dragPlaneNormal, planeHit } from "../../ct/ux/slice-drag";
import { normalTravel } from "./inspect-tools";
import { moveSection } from "./section-clip";

/** The engine cuts the meshes again at most this often while the plane moves. */
const MOVE_PERIOD_MS = 80;

/** The drawn gizmo the drag reads: its group (for visibility) and the handle ball it grabs. */
export interface SectionGizmoTarget {
  group: THREE.Group;
  handle: THREE.Mesh;
}

interface Drag {
  /** Where the ray met the drag plane when the handle was taken. */
  readonly grab: Readonly<Vec3>;
  readonly planePoint: Vec3;
  readonly planeNormal: Vec3;
  /** The section as it was then. */
  readonly from: SectionPlane;
  /** Where the pointer has it by now, if it is not there yet. */
  to: SectionPlane | null;
  movedAt: number;
}

export function useSectionDrag(camera: THREE.Camera, gl: THREE.WebGLRenderer, gizmo: SectionGizmoTarget): void {
  const editor = useEditor();
  const runtime = useViewportRuntime();
  const casterRef = useRef(new THREE.Raycaster());
  const dragRef = useRef<Drag | null>(null);

  const section = () => (gizmo.group.visible ? editor.document.getSnapshot().inspectSection : null);

  const meetsHandle = ({ origin, direction }: PointerRay): boolean => {
    const caster = casterRef.current;
    caster.ray.origin.set(origin[0], origin[1], origin[2]);
    caster.ray.direction.set(direction[0], direction[1], direction[2]);
    return caster.intersectObject(gizmo.handle, false).length > 0;
  };

  const move = (drag: Drag) => {
    if (drag.to !== null) {
      moveSection(editor, drag.to);
      drag.to = null;
      drag.movedAt = performance.now();
    }
  };

  /** Lets go of the handle, after the last move of a pointer that was released. */
  const endDrag = (released: boolean) => {
    const drag = dragRef.current;
    if (drag === null) {
      return;
    }
    if (released) {
      move(drag);
    }
    dragRef.current = null;
    gl.domElement.style.cursor = "";
    runtime.setDragging(false);
  };

  useEffect(() => () => endDrag(false), []);

  useInputSlot(editor.pointer.handles, "sectionDrag", {
    id: "section-plane-handle",
    onPointer(sample, ctx) {
      const { style } = gl.domElement;

      if (sample.phase === "down") {
        const shown = section();
        if (sample.button !== 0 || sample.isExtraFinger || dragRef.current !== null || shown === null) {
          return "pass";
        }
        if (editor.toolState.getSnapshot().sculpt !== null || toolViewport(editor.toolbox).blocksHandles) {
          return "pass";
        }
        const ray = sample.ray?.() ?? null;
        if (ray === null || !meetsHandle(ray)) {
          return "pass";
        }
        const { normal } = shown.plane;
        const seen = camera.getWorldDirection(new THREE.Vector3());
        const planeNormal = dragPlaneNormal([...normal], [seen.x, seen.y, seen.z]);
        if (planeNormal === null) {
          return "pass";
        }
        const { x, y, z } = gizmo.handle.getWorldPosition(new THREE.Vector3());
        const grab = planeHit(ray.origin, ray.direction, [x, y, z], planeNormal);
        if (grab === null) {
          return "pass";
        }
        dragRef.current = { grab, planePoint: [x, y, z], planeNormal, from: shown.plane, to: null, movedAt: 0 };
        runtime.setDragging(true);
        style.cursor = "grabbing";
        return "capture";
      }

      if (sample.phase === "move") {
        const drag = dragRef.current;
        const ray = sample.ray?.() ?? null;
        if (ctx.isCaptured && drag !== null) {
          const now = ray === null ? null : planeHit(ray.origin, ray.direction, drag.planePoint, drag.planeNormal);
          if (now !== null) {
            const { normal, origin } = drag.from;
            const t = normalTravel(drag.grab, now, normal);
            drag.to = { origin: [origin[0] + normal[0] * t, origin[1] + normal[1] * t, origin[2] + normal[2] * t], normal };
            if (performance.now() - drag.movedAt >= MOVE_PERIOD_MS) {
              move(drag);
            }
          }
          return "consume";
        }
        if ((sample.buttons ?? 0) === 0 && !runtime.dragging && section() !== null && ray !== null) {
          style.cursor = meetsHandle(ray) ? "grab" : "";
        }
        return "pass";
      }

      if ((sample.phase === "up" || sample.phase === "cancel") && ctx.isCaptured) {
        endDrag(sample.phase === "up");
        return "consume";
      }

      if (sample.phase === "leave" && dragRef.current === null) {
        style.cursor = "";
      }
      return "pass";
    },
    onCaptureLost() {
      endDrag(false);
    },
  });
}
