// The viewport deform tools' pointer handling (#193): dragging an FFD cage
// control point on a camera-facing plane, and the ARAP Pin / Handle, XPBD Pin
// and Kelvinlet Drag tools on the active mesh's surface. A drag is an edit: it
// solves once, on release, and one that is cut short or whose solve fails puts
// its control point or handle back. Presses that miss pass through so camera
// navigation keeps working.
// Routed through `editor.pointer.modal` (`"deformCage"` / `"deformSurface"` slots, `owner: "wave6Deform"`):
// capture automatically locks camera navigation via `NavigationLock`.
import type { RootState } from "@react-three/fiber";
import type { FfdLatticeData, FreeformProtection, FreeformReport, MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { type RefObject, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import type { Edit, Editor } from "../../../editor-core";
import { useEditor } from "../../../editor-core/react";
import type { Wave6DeformState } from "../../../editor-core/state/types";
import { useInputSlot } from "../../../viewport/ux/use-viewport-interaction";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import { dragProtection } from "./deform-protection";
import {
  arapOptions,
  buildKelvinletLoadFromDrag,
  type DeformDomain,
  formatError,
  formatFreeformReport,
  kelvinletOptions,
  requireDeformDomain,
} from "./deform-solve";
import { applyDisplacementToLattice, resetLatticeOffsets, type Vec3Tuple } from "./ffd-lattice";
import type { SculptMask } from "./sculpt";
import { patchDeform, updateDeform } from "./use-deform-state";

/** The Kelvinlet pull being dragged, from the grab point to the pointer, in mesh-local space. */
export interface KelvinletPreview {
  start: Vec3Tuple;
  end: Vec3Tuple;
}

/** What the drags need from the R3F root. */
export type DeformDragThree = Pick<RootState, "camera" | "gl" | "raycaster" | "invalidate">;

/** What both drag hooks read: the layer's ref stays the layer's, read at event time. */
export interface DeformDragInput {
  store: SceneStore;
  activeTool: Wave6DeformState["activeTool"];
  activeMesh: MeshHandle | null;
  /** The current sculpt mask, refreshed every render. */
  maskRef: RefObject<SculptMask | null>;
  three: DeformDragThree;
}

/** A drag of a cage's control point. */
interface CageDrag {
  readonly edit: Edit;
  readonly mesh: MeshHandle;
  readonly cpIndex: number;
  /** The cage at the press, and as the drag has it. */
  readonly startLattice: FfdLatticeData;
  lattice: FfdLatticeData;
  readonly startLocal: THREE.Vector3;
  readonly invMat: THREE.Matrix4;
  readonly plane: THREE.Plane;
  delta: Vec3Tuple;
}

/** A drag from a point of the surface: an ARAP handle to its target, or a Kelvinlet pull. */
interface SurfaceDrag {
  readonly edit: Edit;
  readonly mesh: MeshHandle;
  /** The ARAP handle's vertex; null for a pull. */
  readonly vertex: number | null;
  /** The ARAP handles as the drag has them. */
  handles: Wave6DeformState["arapHandles"];
  readonly start: Vec3Tuple;
  end: Vec3Tuple;
  readonly invMat: THREE.Matrix4;
  readonly plane: THREE.Plane;
}

function nearestTriangleVertex(
  hit: THREE.Intersection,
  positions: ArrayLike<number>,
  invMatrix: THREE.Matrix4,
): number | null {
  if (!hit.face) return null;
  const localHit = hit.point.clone().applyMatrix4(invMatrix);
  const candidates = [hit.face.a, hit.face.b, hit.face.c];
  let best = candidates[0];
  let bestDistSq = Infinity;
  for (const v of candidates) {
    const base = v * 3;
    if (base + 2 >= positions.length) continue;
    const dx = positions[base] - localHit.x;
    const dy = positions[base + 1] - localHit.y;
    const dz = positions[base + 2] - localHit.z;
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestDistSq) {
      bestDistSq = d2;
      best = v;
    }
  }
  return best;
}

/**
 * What a drag's edit is committed with: `solve` moves the vertices of `mesh`,
 * by the deform settings of the release and off the masked ones, and the panel
 * says what came of it.
 */
async function landDrag(
  { editor, store, maskRef }: { editor: Editor } & Pick<DeformDragInput, "store" | "maskRef">,
  { edit, mesh }: CageDrag | SurfaceDrag,
  solve: (
    domain: DeformDomain,
    deform: Wave6DeformState,
    protect: FreeformProtection | undefined,
  ) => FreeformReport | Promise<FreeformReport>,
): Promise<void> {
  const { toolState } = editor;
  const { deform } = toolState.getSnapshot().wave6;
  try {
    await edit.ready;
    if (edit.signal.aborted) {
      return;
    }
    const protect = dragProtection(deform.xpbdProtectMask, maskRef.current, mesh);
    const report = await solve(requireDeformDomain(store), deform, protect);
    store.commitFrame();
    patchDeform(toolState, { lastReport: formatFreeformReport(edit.label, report) });
  } catch (err) {
    patchDeform(toolState, { lastReport: `${edit.label} failed: ${formatError(err)}` });
    throw err;
  }
}

/**
 * FFD Cage sphere pointer drag on camera-facing plane; preserves camera navigation
 * when inactive or clicking empty space. Returns hovered & active control point indices.
 */
export function useFfdCageDrag(
  input: DeformDragInput & {
    hasLattice: boolean;
    /** The control point spheres, indexed like the lattice (`userData.cpIndex`). */
    cpMeshRefs: RefObject<Array<THREE.Mesh | null>>;
  },
): { hoveredCp: number | null; activeCp: number | null } {
  const { store, activeTool, activeMesh, hasLattice, cpMeshRefs, maskRef } = input;
  const editor = useEditor();
  const { toolState, pointer } = editor;
  const { camera, raycaster, invalidate } = input.three;
  const runtime = useViewportRuntime();
  const [hoveredCp, setHoveredCp] = useState<number | null>(null);
  const [activeCp, setActiveCp] = useState<number | null>(null);
  const active = activeTool === "ffdCage" && activeMesh !== null && hasLattice;

  const draggingRef = useRef<CageDrag | null>(null);

  /** Lets go of the drag in hand, and returns it. */
  const releaseDrag = () => {
    const drag = draggingRef.current;
    if (drag !== null) {
      draggingRef.current = null;
      runtime.setDragging(false);
      setActiveCp(null);
    }
    return drag;
  };
  const cutShort = () => releaseDrag()?.edit.cancel();

  useEffect(() => {
    if (!active) {
      setHoveredCp(null);
    }
    return cutShort;
  }, [active, activeMesh]);

  useInputSlot(
    pointer.modal,
    "deformCage",
    {
      id: "deform-ffd-cage",
      owner: "wave6Deform",
      onPointer(sample, ctx) {
        if (activeMesh === null) {
          return "pass";
        }
        const ray = sample.ray?.();
        if (sample.phase === "down") {
          if (sample.button !== 0 || sample.isExtraFinger || ray === null || ray === undefined) {
            return "pass";
          }
          const targets = cpMeshRefs.current.filter((m): m is THREE.Mesh => m !== null);
          if (targets.length === 0) {
            return "pass";
          }
          raycaster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
          raycaster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
          const hits = raycaster.intersectObjects(targets, false);
          if (hits.length === 0) {
            return "pass";
          }
          const cpIndex = Number(hits[0].object.userData.cpIndex);
          if (!Number.isInteger(cpIndex)) {
            return "pass";
          }
          const startLattice = toolState.getSnapshot().wave6.deform.ffdLattice;
          if (!startLattice) {
            return "pass";
          }
          const edit = editor.edits.begin({ label: "FFD Drag", detail: editor.document.itemOf(activeMesh)?.name });
          if (edit === null) {
            return "pass"; // A command runs: the camera keeps the gesture.
          }

          const startWorld = new THREE.Vector3();
          hits[0].object.getWorldPosition(startWorld);
          const camDir = new THREE.Vector3();
          camera.getWorldDirection(camDir);
          const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, startWorld);
          const invMat = new THREE.Matrix4();
          try {
            invMat.fromArray(store.scene.matrix4(activeMesh)).invert();
          } catch {
            invMat.identity();
          }
          const startLocal = startWorld.clone().applyMatrix4(invMat);

          const drag: CageDrag = {
            edit,
            mesh: activeMesh,
            cpIndex,
            startLattice,
            lattice: startLattice,
            startLocal,
            invMat,
            plane,
            delta: [0, 0, 0],
          };
          draggingRef.current = drag;
          edit.onEnd((outcome) => {
            if (outcome === "cancelled") {
              // Not over what has set the cage since.
              updateDeform(toolState, (now) => (now.ffdLattice === drag.lattice ? { ffdLattice: startLattice } : {}));
            }
          });
          runtime.setDragging(true);
          setActiveCp(cpIndex);
          invalidate();
          return "capture";
        }

        if (sample.phase === "move") {
          const drag = draggingRef.current;
          if (ctx.isCaptured && drag !== null) {
            if (ray === null || ray === undefined) {
              return "consume";
            }
            raycaster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
            raycaster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
            const hitWorld = new THREE.Vector3();
            if (!raycaster.ray.intersectPlane(drag.plane, hitWorld)) {
              return "consume";
            }
            drag.delta = hitWorld.applyMatrix4(drag.invMat).sub(drag.startLocal).toArray();
            drag.lattice = applyDisplacementToLattice(drag.startLattice, drag.cpIndex, drag.delta);
            patchDeform(toolState, { ffdLattice: drag.lattice });
            invalidate();
            return "consume";
          }
          if ((sample.buttons ?? 0) === 0 && ray !== null && ray !== undefined) {
            const targets = cpMeshRefs.current.filter((m): m is THREE.Mesh => m !== null);
            if (targets.length > 0) {
              raycaster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
              raycaster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
              const hits = raycaster.intersectObjects(targets, false);
              const nextHover = hits.length > 0 ? Number(hits[0].object.userData.cpIndex) : null;
              setHoveredCp((prev) => (prev === nextHover ? prev : nextHover));
            }
          }
          return "pass";
        }

        if (sample.phase === "up" && ctx.isCaptured) {
          const drag = releaseDrag();
          if (drag === null) {
            return "consume";
          }
          if (Math.hypot(...drag.delta) <= 1e-6) {
            void drag.edit.commit(); // A click: nothing to solve.
            return "consume";
          }
          void drag.edit.commit(
            landDrag({ editor, store, maskRef }, drag, (domain, _deform, protect) =>
              domain.applyFfd(drag.mesh, {
                // The mesh has what the cage already was: only this drag's part.
                lattice: applyDisplacementToLattice(resetLatticeOffsets(drag.startLattice), drag.cpIndex, drag.delta),
                outsideMode: "clamp",
                protect,
              }),
            ),
          );
          return "consume";
        }

        if (sample.phase === "cancel" && ctx.isCaptured) {
          cutShort();
          return "consume";
        }

        return "pass";
      },
      onCaptureLost: cutShort,
    },
    { active },
  );

  return { hoveredCp, activeCp };
}

/**
 * ARAP Pin / Handle / XPBD Pin / Kelvinlet Drag pointer tools on the active mesh surface.
 * Returns the Kelvinlet pull while one is dragged.
 */
export function useSurfaceDeformDrag(input: DeformDragInput): KelvinletPreview | null {
  const { store, activeTool, activeMesh, maskRef } = input;
  const editor = useEditor();
  const { toolState, pointer } = editor;
  const { camera, raycaster, invalidate } = input.three;
  const runtime = useViewportRuntime();
  const [kelvinletPreview, setKelvinletPreview] = useState<KelvinletPreview | null>(null);
  const active =
    activeMesh !== null &&
    (activeTool === "arapPin" ||
      activeTool === "arapHandle" ||
      activeTool === "xpbdPin" ||
      activeTool === "kelvinletDrag");

  const draggingRef = useRef<SurfaceDrag | null>(null);

  /** Lets go of the drag in hand, and returns it. */
  const releaseDrag = () => {
    const drag = draggingRef.current;
    if (drag !== null) {
      draggingRef.current = null;
      runtime.setDragging(false);
    }
    setKelvinletPreview(null);
    return drag;
  };
  const cutShort = () => releaseDrag()?.edit.cancel();

  useEffect(() => cutShort, [activeTool, activeMesh]);

  useInputSlot(
    pointer.modal,
    "deformSurface",
    {
      id: "deform-surface-drag",
      owner: "wave6Deform",
      onPointer(sample, ctx) {
        const tool = activeTool;
        if (activeMesh === null || !active) {
          return "pass";
        }
        const ray = sample.ray?.();

        if (sample.phase === "down") {
          if (sample.button !== 0 || sample.isExtraFinger || ray === null || ray === undefined) {
            return "pass";
          }
          const binding = runtime.bindings.get(activeMesh);
          if (!binding) {
            return "pass";
          }
          raycaster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
          raycaster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
          const hits = raycaster.intersectObject(binding.object, false);
          if (hits.length === 0) {
            return "pass";
          }

          const invMat = new THREE.Matrix4();
          try {
            invMat.fromArray(store.scene.matrix4(activeMesh)).invert();
          } catch {
            invMat.identity();
          }

          const firstHit = hits[0];
          if (tool === "arapPin" || tool === "xpbdPin") {
            let positions: Float32Array;
            try {
              positions = store.scene.views(activeMesh).positions();
            } catch {
              return "pass";
            }
            const slot = nearestTriangleVertex(firstHit, positions, invMat);
            if (slot === null) {
              return "pass";
            }
            updateDeform(toolState, (prev) => {
              const exists = prev.arapAnchors.includes(slot);
              const nextAnchors = exists ? prev.arapAnchors.filter((v) => v !== slot) : [...prev.arapAnchors, slot];
              return { arapAnchors: nextAnchors };
            });
            return "consume";
          }

          let vertex: number | null = null;
          let start: Vec3Tuple;
          if (tool === "arapHandle") {
            let positions: Float32Array;
            try {
              positions = store.scene.views(activeMesh).positions();
            } catch {
              return "pass";
            }
            vertex = nearestTriangleVertex(firstHit, positions, invMat);
            if (vertex === null) {
              return "pass";
            }
            const b = vertex * 3;
            start = [positions[b], positions[b + 1], positions[b + 2]];
          } else {
            start = firstHit.point.clone().applyMatrix4(invMat).toArray();
          }
          const label = vertex === null ? "Kelvinlet Drag" : "ARAP Drag";
          const edit = editor.edits.begin({ label, detail: editor.document.itemOf(activeMesh)?.name });
          if (edit === null) {
            return "pass"; // A command runs: the camera keeps the gesture.
          }

          const camDir = new THREE.Vector3();
          camera.getWorldDirection(camDir);
          const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, firstHit.point);
          const { arapHandles } = toolState.getSnapshot().wave6.deform;
          const drag: SurfaceDrag = {
            edit,
            mesh: activeMesh,
            vertex,
            handles: arapHandles,
            start,
            end: start,
            invMat,
            plane,
          };
          draggingRef.current = drag;
          runtime.setDragging(true);
          if (vertex === null) {
            setKelvinletPreview({ start, end: start });
          } else {
            drag.handles = [...arapHandles.filter((h) => h.vertex !== vertex), { vertex, target: start }];
            patchDeform(toolState, { arapHandles: drag.handles });
            edit.onEnd((outcome) => {
              if (outcome === "cancelled") {
                // Not over what has set the handles since.
                updateDeform(toolState, (now) => (now.arapHandles === drag.handles ? { arapHandles } : {}));
              }
            });
          }
          return "capture";
        }

        if (sample.phase === "move" && ctx.isCaptured) {
          const drag = draggingRef.current;
          if (drag === null || ray === null || ray === undefined) {
            return "consume";
          }
          raycaster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
          raycaster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
          const hitWorld = new THREE.Vector3();
          if (!raycaster.ray.intersectPlane(drag.plane, hitWorld)) {
            return "consume";
          }
          const { vertex, start } = drag;
          const end = hitWorld.applyMatrix4(drag.invMat).toArray();
          drag.end = end;
          if (vertex === null) {
            setKelvinletPreview({ start, end });
          } else {
            drag.handles = drag.handles.map((h) => (h.vertex === vertex ? { vertex, target: end } : h));
            patchDeform(toolState, { arapHandles: drag.handles });
          }
          invalidate();
          return "consume";
        }

        if (sample.phase === "up" && ctx.isCaptured) {
          const drag = releaseDrag();
          if (drag === null) {
            return "consume";
          }
          const { edit, mesh, vertex, start, end } = drag;
          const delta: Vec3Tuple = [end[0] - start[0], end[1] - start[1], end[2] - start[2]];
          if (Math.hypot(...delta) <= 1e-5) {
            void edit.commit(); // A click: nothing to solve.
            return "consume";
          }
          void edit.commit(
            landDrag({ editor, store, maskRef }, drag, (domain, deform, protect) => {
              if (vertex !== null) {
                return domain.applyArap(mesh, arapOptions(deform, 15, protect));
              }
              const load = buildKelvinletLoadFromDrag(deform.kelvinletKind, delta);
              return domain.applyKelvinlet(mesh, kelvinletOptions(deform, start, load, protect));
            }),
          );
          return "consume";
        }

        if (sample.phase === "cancel" && ctx.isCaptured) {
          cutShort();
          return "consume";
        }

        return "pass";
      },
      onCaptureLost: cutShort,
    },
    { active },
  );

  return kelvinletPreview;
}
