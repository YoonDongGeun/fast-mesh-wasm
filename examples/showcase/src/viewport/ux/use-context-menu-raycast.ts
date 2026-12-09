// Viewport-layer 3D right-click raycast hook for the context menu.
// Extracted from `MeshEditor.tsx` so the UI shell component has zero Three.js
// math or direct `view` singleton access.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { type MouseEvent, type PointerEvent, useCallback, useRef } from "react";
import * as THREE from "three";
import type { AppState, Item } from "../../app/state/app-state";
import { selectMesh } from "../../features/select/ux/selection";
import { useViewportRuntime, type ViewportRuntime } from "./viewport-runtime";

const RIGHT_CLICK_SLOP_PX = 5;

export interface ContextMenuHit {
  readonly x: number;
  readonly y: number;
  readonly targets: Item[];
}

export function useContextMenuRaycast(options: {
  app: AppState;
  scene: Scene | WorkerScene;
  itemCount: number;
  selection: MeshHandle | null;
  select: (mesh: MeshHandle | null) => void;
  onOpen: (menu: ContextMenuHit) => void;
  runtime?: ViewportRuntime;
}): {
  onStagePointerDown: (e: PointerEvent<HTMLElement>) => void;
  onStageContextMenu: (e: MouseEvent<HTMLElement>) => void;
} {
  const { app, scene, itemCount, selection, select, onOpen } = options;
  const ctxRuntime = useViewportRuntime();
  const runtime = options.runtime ?? ctxRuntime;
  const rightDownRef = useRef<{ x: number; y: number } | null>(null);

  const onStagePointerDown = useCallback((e: PointerEvent<HTMLElement>) => {
    if (e.button === 2 && e.target instanceof HTMLCanvasElement) {
      rightDownRef.current = { x: e.clientX, y: e.clientY };
    } else {
      rightDownRef.current = null;
    }
  }, []);

  const onStageContextMenu = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      if (!(e.target instanceof HTMLCanvasElement)) {
        return;
      }
      e.preventDefault();
      const down = rightDownRef.current;
      rightDownRef.current = null;
      if (down !== null && Math.hypot(e.clientX - down.x, e.clientY - down.y) > RIGHT_CLICK_SLOP_PX) {
        // User right-dragged to pan the camera — don't pop up the context menu.
        return;
      }

      const clientX = e.clientX;
      const clientY = e.clientY;
      const canvas = runtime.canvas ?? e.target;
      const camera = runtime.camera;

      if (camera === null || itemCount === 0) {
        onOpen({ x: clientX, y: clientY, targets: [] });
        return;
      }

      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        onOpen({ x: clientX, y: clientY, targets: [] });
        return;
      }
      const ndc = new THREE.Vector2(
        ((clientX - rect.left) / rect.width) * 2 - 1,
        -((clientY - rect.top) / rect.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, camera);
      const { origin, direction } = raycaster.ray;

      void Promise.resolve()
        .then(() =>
          scene.raycast(
            [origin.x, origin.y, origin.z],
            [direction.x, direction.y, direction.z],
          ),
        )
        .then((hit) => {
          const snap = app.getSnapshot();
          const hitItem = hit !== null ? (snap.items.find((i) => i.mesh === hit.mesh) ?? null) : null;
          if (hitItem !== null) {
            const inMulti = snap.multi.length >= 2 && snap.multi.includes(hitItem.mesh);
            const targets = inMulti
              ? snap.items.filter((i) => snap.multi.includes(i.mesh))
              : [hitItem];
            if (!inMulti) {
              selectMesh(app, select, selection, hitItem.mesh, false);
            }
            onOpen({ x: clientX, y: clientY, targets });
          } else {
            onOpen({ x: clientX, y: clientY, targets: [] });
          }
        })
        .catch(() => {
          onOpen({ x: clientX, y: clientY, targets: [] });
        });
    },
    [app, itemCount, onOpen, runtime, scene, select, selection],
  );

  return { onStagePointerDown, onStageContextMenu };
}
