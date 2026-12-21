// The viewport deform tools' pointer handling (#193): dragging an FFD cage
// control point on a camera-facing plane, and the ARAP Pin / Handle, XPBD Pin
// and Kelvinlet Drag tools on the active mesh's surface. A drag solves once,
// on release. Presses that miss pass through so camera navigation keeps working.
// Routed through `editor.pointer.modal` (`"deformCage"` / `"deformSurface"` slots, `owner: "wave6Deform"`):
// capture automatically locks camera navigation via `NavigationLock`.
import type { RootState } from "@react-three/fiber";
import type { FfdLatticeData, MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { type RefObject, useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { useEditor } from "../../../editor-core/react";
import type { Wave6DeformState } from "../../../editor-core/state/types";
import { useInputSlot } from "../../../viewport/ux/use-viewport-interaction";
import { useViewportRuntime } from "../../../viewport/ux/viewport-runtime";
import { dragProtection } from "./deform-protection";
import {
  arapOptions,
  buildKelvinletLoadFromDrag,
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

/** What both drag hooks read: the layer's refs stay the layer's, read at event time. */
export interface DeformDragInput {
  store: SceneStore;
  activeTool: Wave6DeformState["activeTool"];
  activeMesh: MeshHandle | null;
  /** The current `wave6.deform`, refreshed every render. */
  deformRef: RefObject<Wave6DeformState>;
  /** The current sculpt mask, refreshed every render. */
  maskRef: RefObject<SculptMask | null>;
  three: DeformDragThree;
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
  const { store, activeTool, activeMesh, hasLattice, cpMeshRefs, deformRef, maskRef } = input;
  const { toolState, pointer } = useEditor();
  const { camera, raycaster, invalidate } = input.three;
  const runtime = useViewportRuntime();
  const [hoveredCp, setHoveredCp] = useState<number | null>(null);
  const [activeCp, setActiveCp] = useState<number | null>(null);
  const active = activeTool === "ffdCage" && activeMesh !== null && hasLattice;

  const draggingRef = useRef<{
    cpIndex: number;
    startLattice: FfdLatticeData;
    startLocal: THREE.Vector3;
    invMat: THREE.Matrix4;
    dragPlane: THREE.Plane;
    lastDelta: Vec3Tuple;
  } | null>(null);
  const disposedRef = useRef(false);

  const releaseDrag = () => {
    if (draggingRef.current !== null) {
      draggingRef.current = null;
      runtime.setDragging(false);
      setActiveCp(null);
    }
  };

  useEffect(() => {
    disposedRef.current = false;
    if (!active) {
      releaseDrag();
      setHoveredCp(null);
      setActiveCp(null);
    }
    return () => {
      disposedRef.current = true;
      releaseDrag();
    };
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
          const curLattice = deformRef.current.ffdLattice;
          if (!curLattice) {
            return "pass";
          }

          const startWorld = new THREE.Vector3();
          hits[0].object.getWorldPosition(startWorld);
          const camDir = new THREE.Vector3();
          camera.getWorldDirection(camDir);
          const dragPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, startWorld);
          const invMat = new THREE.Matrix4();
          try {
            invMat.fromArray(store.scene.matrix4(activeMesh)).invert();
          } catch {
            invMat.identity();
          }
          const startLocal = startWorld.clone().applyMatrix4(invMat);

          draggingRef.current = {
            cpIndex,
            startLattice: curLattice,
            startLocal,
            invMat,
            dragPlane,
            lastDelta: [0, 0, 0],
          };
          runtime.setDragging(true);
          setActiveCp(cpIndex);
          invalidate();
          return "capture";
        }

        if (sample.phase === "move") {
          const state = draggingRef.current;
          if (ctx.isCaptured && state !== null) {
            if (ray === null || ray === undefined) {
              return "consume";
            }
            raycaster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
            raycaster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
            const hitWorld = new THREE.Vector3();
            if (!raycaster.ray.intersectPlane(state.dragPlane, hitWorld)) {
              return "consume";
            }
            const hitLocal = hitWorld.applyMatrix4(state.invMat);
            const dx = hitLocal.x - state.startLocal.x;
            const dy = hitLocal.y - state.startLocal.y;
            const dz = hitLocal.z - state.startLocal.z;
            state.lastDelta = [dx, dy, dz];

            const baseIdx = state.cpIndex * 3;
            const startOff: Vec3Tuple = [
              state.startLattice.offsets[baseIdx] + dx,
              state.startLattice.offsets[baseIdx + 1] + dy,
              state.startLattice.offsets[baseIdx + 2] + dz,
            ];
            const nextLattice = applyDisplacementToLattice(state.startLattice, state.cpIndex, startOff, "set");
            patchDeform(toolState, { ffdLattice: nextLattice });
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
          const state = draggingRef.current;
          releaseDrag();
          if (state === null) {
            return "consume";
          }
          const [dx, dy, dz] = state.lastDelta;
          if (Math.hypot(dx, dy, dz) <= 1e-6) {
            return "consume";
          }
          const targetMesh = activeMesh;
          void (async () => {
            try {
              const domain = requireDeformDomain(store);
              const stepLattice = applyDisplacementToLattice(
                resetLatticeOffsets(state.startLattice),
                state.cpIndex,
                [dx, dy, dz],
                "set",
              );
              const protect = dragProtection(deformRef.current.xpbdProtectMask, maskRef.current, targetMesh);
              const report = await domain.applyFfd(targetMesh, {
                lattice: stepLattice,
                outsideMode: "clamp",
                protect,
              });
              store.commitFrame();
              if (!disposedRef.current) {
                patchDeform(toolState, { lastReport: formatFreeformReport("FFD Drag", report) });
              }
            } catch (err) {
              if (!disposedRef.current) {
                patchDeform(toolState, { lastReport: `FFD Drag failed: ${formatError(err)}` });
              }
            }
          })();
          return "consume";
        }

        if (sample.phase === "cancel" && ctx.isCaptured) {
          releaseDrag();
          return "consume";
        }

        return "pass";
      },
      onCaptureLost() {
        releaseDrag();
      },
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
  const { store, activeTool, activeMesh, deformRef, maskRef } = input;
  const { toolState, pointer } = useEditor();
  const { camera, raycaster, invalidate } = input.three;
  const runtime = useViewportRuntime();
  const [kelvinletPreview, setKelvinletPreview] = useState<KelvinletPreview | null>(null);
  const active =
    activeMesh !== null &&
    (activeTool === "arapPin" ||
      activeTool === "arapHandle" ||
      activeTool === "xpbdPin" ||
      activeTool === "kelvinletDrag");

  const activeDragRef = useRef<
    | {
        kind: "arapHandle";
        vertex: number;
        startLocal: Vec3Tuple;
        lastTarget: Vec3Tuple;
        invMat: THREE.Matrix4;
        plane: THREE.Plane;
      }
    | {
        kind: "kelvinletDrag";
        startLocal: Vec3Tuple;
        lastLocal: Vec3Tuple;
        invMat: THREE.Matrix4;
        plane: THREE.Plane;
      }
    | null
  >(null);
  const disposedRef = useRef(false);

  const releaseDrag = () => {
    if (activeDragRef.current !== null) {
      activeDragRef.current = null;
      runtime.setDragging(false);
    }
    setKelvinletPreview(null);
  };

  useEffect(() => {
    disposedRef.current = false;
    if (!active) {
      releaseDrag();
    }
    return () => {
      disposedRef.current = true;
      releaseDrag();
    };
  }, [active, activeTool, activeMesh]);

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
          const localHitVec = firstHit.point.clone().applyMatrix4(invMat);
          const startLocal: Vec3Tuple = [localHitVec.x, localHitVec.y, localHitVec.z];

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

          const camDir = new THREE.Vector3();
          camera.getWorldDirection(camDir);
          const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camDir, firstHit.point);

          if (tool === "arapHandle") {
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
            const b = slot * 3;
            const vPos: Vec3Tuple = [positions[b], positions[b + 1], positions[b + 2]];
            updateDeform(toolState, (prev) => {
              const rest = prev.arapHandles.filter((h) => h.vertex !== slot);
              return { arapHandles: [...rest, { vertex: slot, target: vPos }] };
            });
            activeDragRef.current = {
              kind: "arapHandle",
              vertex: slot,
              startLocal: vPos,
              lastTarget: vPos,
              invMat,
              plane,
            };
            runtime.setDragging(true);
            return "capture";
          }

          // tool === "kelvinletDrag"
          activeDragRef.current = {
            kind: "kelvinletDrag",
            startLocal,
            lastLocal: startLocal,
            invMat,
            plane,
          };
          runtime.setDragging(true);
          setKelvinletPreview({ start: startLocal, end: startLocal });
          return "capture";
        }

        if (sample.phase === "move" && ctx.isCaptured) {
          const drag = activeDragRef.current;
          if (drag === null || ray === null || ray === undefined) {
            return "consume";
          }
          raycaster.ray.origin.set(ray.origin[0], ray.origin[1], ray.origin[2]);
          raycaster.ray.direction.set(ray.direction[0], ray.direction[1], ray.direction[2]);
          const hitWorld = new THREE.Vector3();
          if (!raycaster.ray.intersectPlane(drag.plane, hitWorld)) {
            return "consume";
          }
          const hitLocal = hitWorld.applyMatrix4(drag.invMat);
          const target: Vec3Tuple = [hitLocal.x, hitLocal.y, hitLocal.z];

          if (drag.kind === "arapHandle") {
            drag.lastTarget = target;
            const vertex = drag.vertex;
            updateDeform(toolState, (prev) => ({
              arapHandles: prev.arapHandles.map((h) => (h.vertex === vertex ? { vertex, target } : h)),
            }));
          } else {
            drag.lastLocal = target;
            setKelvinletPreview({ start: drag.startLocal, end: target });
          }
          invalidate();
          return "consume";
        }

        if (sample.phase === "up" && ctx.isCaptured) {
          const drag = activeDragRef.current;
          releaseDrag();
          if (drag === null) {
            return "consume";
          }
          const targetMesh = activeMesh;

          if (drag.kind === "arapHandle") {
            const dx = drag.lastTarget[0] - drag.startLocal[0];
            const dy = drag.lastTarget[1] - drag.startLocal[1];
            const dz = drag.lastTarget[2] - drag.startLocal[2];
            if (Math.hypot(dx, dy, dz) <= 1e-5) {
              return "consume";
            }
            void (async () => {
              try {
                const domain = requireDeformDomain(store);
                const cur = deformRef.current;
                const protect = dragProtection(cur.xpbdProtectMask, maskRef.current, targetMesh);
                const report = await domain.applyArap(targetMesh, arapOptions(cur, 15, protect));
                store.commitFrame();
                if (!disposedRef.current) {
                  patchDeform(toolState, { lastReport: formatFreeformReport("ARAP Drag", report) });
                }
              } catch (err) {
                if (!disposedRef.current) {
                  patchDeform(toolState, { lastReport: `ARAP Drag failed: ${formatError(err)}` });
                }
              }
            })();
            return "consume";
          }

          const delta: Vec3Tuple = [
            drag.lastLocal[0] - drag.startLocal[0],
            drag.lastLocal[1] - drag.startLocal[1],
            drag.lastLocal[2] - drag.startLocal[2],
          ];
          if (Math.hypot(delta[0], delta[1], delta[2]) <= 1e-5) {
            return "consume";
          }
          void (async () => {
            try {
              const domain = requireDeformDomain(store);
              const cur = deformRef.current;
              const protect = dragProtection(cur.xpbdProtectMask, maskRef.current, targetMesh);
              const load = buildKelvinletLoadFromDrag(cur.kelvinletKind, delta);
              const report = await domain.applyKelvinlet(
                targetMesh,
                kelvinletOptions(cur, drag.startLocal, load, protect),
              );
              store.commitFrame();
              if (!disposedRef.current) {
                patchDeform(toolState, { lastReport: formatFreeformReport("Kelvinlet Drag", report) });
              }
            } catch (err) {
              if (!disposedRef.current) {
                patchDeform(toolState, { lastReport: `Kelvinlet Drag failed: ${formatError(err)}` });
              }
            }
          })();
          return "consume";
        }

        if (sample.phase === "cancel" && ctx.isCaptured) {
          releaseDrag();
          return "consume";
        }

        return "pass";
      },
      onCaptureLost() {
        releaseDrag();
      },
    },
    { active },
  );

  return kelvinletPreview;
}
