// The vertex under the pointer, for the Group mode's hover tip (`runtime.hover`).
// Routed through `editor.pointer.scene` (`"hoverRay"` slot, passive `"pass"` observer)
// with zero direct canvas listeners.
import type { Scene } from "fast-mesh-wasm";
import type { PointerRay } from "fast-mesh-wasm/editor";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEffect, useRef } from "react";
import { useEditor } from "../../editor-core/react";
import { nearestCorner, raycastVisibleSurface } from "../../engine/ops/surface-raycast";
import { HOVER_PERIOD_MS } from "./surface-raycast";
import { tapSlop } from "./touch";
import { useInputSlot } from "./use-viewport-interaction";
import { useViewportRuntime } from "./viewport-runtime";

/**
 * The vertex under the pointer, into `runtime.hover`: the engine's raycast
 * (its BVH) from the camera through the pointer, the hit triangle's corner
 * with the largest barycentric weight. One raycast at a time, at most every
 * HOVER_PERIOD_MS, for the latest pointer position; none while a button is
 * down (orbiting, or the gizmo dragging). Cleared when the pointer leaves
 * the canvas and on unmount.
 */
export function useHoverRay(scene: Scene | WorkerScene): void {
  const editor = useEditor();
  const runtime = useViewportRuntime();
  const stateRef = useRef<{
    alive: boolean;
    pending: { x: number; y: number; ray: PointerRay; isTap: boolean } | null;
    running: boolean;
    last: number;
    timer: ReturnType<typeof setTimeout> | undefined;
    fingerAt: { x: number; y: number; ray: PointerRay } | null;
    fingerDown: boolean;
  }>({
    alive: true,
    pending: null,
    running: false,
    last: -Infinity,
    timer: undefined,
    fingerAt: null,
    fingerDown: false,
  });

  useEffect(() => {
    const st = stateRef.current;
    st.alive = true;
    return () => {
      st.alive = false;
      clearTimeout(st.timer);
      st.timer = undefined;
      st.pending = null;
      st.fingerAt = null;
      st.fingerDown = false;
      runtime.setHover(null);
    };
  }, [runtime, scene]);

  const scheduleRun = () => {
    const st = stateRef.current;
    if (!st.alive || st.running || st.pending === null) {
      return;
    }
    const wait = st.last + HOVER_PERIOD_MS - performance.now();
    if (wait > 0) {
      st.timer ??= setTimeout(() => {
        st.timer = undefined;
        scheduleRun();
      }, wait);
      return;
    }
    const at = st.pending;
    st.pending = null;
    st.running = true;
    st.last = performance.now();
    raycastVisibleSurface(editor.store, at.ray.origin, at.ray.direction)
      .then(
        (hit) => {
          if (!st.alive || st.fingerDown) {
            return;
          }
          if (hit === null) {
            runtime.setHover(null);
            return;
          }
          const { x, y, isTap } = at;
          runtime.setHover({ mesh: hit.mesh, slot: nearestCorner(scene, hit), x, y, isTap });
        },
        () => {
          // A mesh removed (or the scene restarted) meanwhile: the next move asks again.
        },
      )
      .finally(() => {
        st.running = false;
        scheduleRun();
      });
  };

  useInputSlot(
    editor.pointer.scene,
    "hoverRay",
    {
      id: "hover-ray",
      onPointer(sample) {
      const st = stateRef.current;
      if (sample.phase === "move") {
        if ((sample.buttons ?? 0) !== 0 || runtime.dragging) {
          return "pass";
        }
        const ray = sample.ray?.();
        if (ray === null || ray === undefined) {
          return "pass";
        }
        st.pending = { x: sample.clientX, y: sample.clientY, ray, isTap: false };
        scheduleRun();
        return "pass";
      }

      if (sample.phase === "leave") {
        // A lifted finger leaves the canvas: that is when a tap's tip appears.
        if (sample.pointerType === "touch") {
          return "pass";
        }
        st.pending = null;
        runtime.setHover(null);
        return "pass";
      }

      if (sample.phase === "down" && sample.pointerType === "touch") {
        st.fingerDown = true;
        const ray = sample.isExtraFinger ? null : (sample.ray?.() ?? null);
        st.fingerAt = ray === null ? null : { x: sample.clientX, y: sample.clientY, ray };
        st.pending = null;
        runtime.setHover(null);
        return "pass";
      }

      if ((sample.phase === "up" || sample.phase === "cancel") && sample.pointerType === "touch") {
        st.fingerDown = false;
        const at = st.fingerAt;
        st.fingerAt = null;
        if (
          sample.phase === "up" &&
          at !== null &&
          Math.hypot(sample.clientX - at.x, sample.clientY - at.y) <= tapSlop("touch", 0)
        ) {
          st.pending = { ...at, isTap: true };
          scheduleRun();
        }
      }
      return "pass";
    },
  }, { ignoreDragGuard: true });
}
