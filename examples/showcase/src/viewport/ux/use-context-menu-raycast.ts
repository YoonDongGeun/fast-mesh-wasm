// Viewport-layer 3D right-click raycast hook for the context menu.
// Routes through `editor.pointer` (`onContextMenu`) when an `Editor` is present,
// falling back to DOM stage handlers only when rendered standalone outside `<EditorProvider>`.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { PointerRay } from "fast-mesh-wasm/editor";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { type MouseEvent, type PointerEvent, useCallback, useEffect, useRef } from "react";
import * as THREE from "three";
import type { AppState, Item } from "../../app/state/app-state";
import { useOptionalEditor } from "../../editor-core/react";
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
  const editor = useOptionalEditor();
  const ctxRuntime = useViewportRuntime();
  const runtime = options.runtime ?? ctxRuntime;
  const rightDownRef = useRef<{ x: number; y: number } | null>(null);

  const openForRay = useCallback(
    (clientX: number, clientY: number, ray: PointerRay | null) => {
      if (ray === null || itemCount === 0) {
        onOpen({ x: clientX, y: clientY, targets: [] });
        return;
      }
      void Promise.resolve()
        .then(() => scene.raycast(ray.origin, ray.direction))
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
    [app, itemCount, onOpen, scene, select, selection],
  );

  const openForRayRef = useRef(openForRay);
  openForRayRef.current = openForRay;

  // Primary path: register directly on `editor.pointer` (dispatched by CanvasInputAdapter).
  useEffect(() => {
    if (editor === null) {
      return;
    }
    return editor.pointer.register({
      id: "viewport-context-menu",
      layer: "default",
      onContextMenu(sample) {
        openForRayRef.current(sample.clientX, sample.clientY, sample.ray?.() ?? null);
        return true;
      },
    });
  }, [editor]);

  // Standalone fallback (only active when rendered without `<EditorProvider>`).
  const onStagePointerDown = useCallback(
    (e: PointerEvent<HTMLElement>) => {
      if (editor !== null) {
        return;
      }
      if (e.button === 2 && e.target instanceof HTMLCanvasElement) {
        rightDownRef.current = { x: e.clientX, y: e.clientY };
      } else {
        rightDownRef.current = null;
      }
    },
    [editor],
  );

  const onStageContextMenu = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      if (editor !== null || !(e.target instanceof HTMLCanvasElement)) {
        return;
      }
      e.preventDefault();
      const down = rightDownRef.current;
      rightDownRef.current = null;
      if (down !== null && Math.hypot(e.clientX - down.x, e.clientY - down.y) > RIGHT_CLICK_SLOP_PX) {
        // User right-dragged to pan the camera — don't pop up the context menu.
        return;
      }

      const canvas = runtime.canvas ?? e.target;
      const camera = runtime.camera;
      if (camera === null) {
        openForRay(e.clientX, e.clientY, null);
        return;
      }
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        openForRay(e.clientX, e.clientY, null);
        return;
      }
      const ndc = new THREE.Vector2(
        ((e.clientX - rect.left) / rect.width) * 2 - 1,
        -((e.clientY - rect.top) / rect.height) * 2 + 1,
      );
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, camera);
      const { origin, direction } = raycaster.ray;
      openForRay(e.clientX, e.clientY, {
        origin: [origin.x, origin.y, origin.z],
        direction: [direction.x, direction.y, direction.z],
      });
    },
    [editor, openForRay, runtime],
  );

  return { onStagePointerDown, onStageContextMenu };
}
