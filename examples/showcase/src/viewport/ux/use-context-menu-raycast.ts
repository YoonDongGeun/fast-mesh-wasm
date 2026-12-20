// Viewport-layer 3D right-click raycast hook for the context menu.
// Routes through `editor.pointer` (`onContextMenu`).
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { PointerRay } from "fast-mesh-wasm/editor";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { type MouseEvent, type PointerEvent, useCallback, useEffect, useRef } from "react";
import { useEditor } from "../../editor-core/react";
import type { Item } from "../../editor-core/state/types";
import { selectMesh } from "../../shared/domain/selection";
import type { ViewportRuntime } from "./viewport-runtime";

export interface ContextMenuHit {
  readonly x: number;
  readonly y: number;
  readonly targets: Item[];
}

export function useContextMenuRaycast(options: {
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
  const { scene, itemCount, selection, select, onOpen } = options;
  const editor = useEditor();
  const { document: doc } = editor;

  const openForRay = useCallback(
    (clientX: number, clientY: number, ray: PointerRay | null) => {
      if (ray === null || itemCount === 0) {
        onOpen({ x: clientX, y: clientY, targets: [] });
        return;
      }
      void Promise.resolve()
        .then(() => scene.raycast(ray.origin, ray.direction))
        .then((hit) => {
          const snap = doc.getSnapshot();
          const hitItem = hit !== null ? (snap.items.find((i) => i.mesh === hit.mesh) ?? null) : null;
          if (hitItem !== null) {
            const inMulti = snap.multi.length >= 2 && snap.multi.includes(hitItem.mesh);
            const targets = inMulti
              ? snap.items.filter((i) => snap.multi.includes(i.mesh))
              : [hitItem];
            if (!inMulti) {
              selectMesh(doc, select, selection, hitItem.mesh, false);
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
    [doc, itemCount, onOpen, scene, select, selection],
  );

  const openForRayRef = useRef(openForRay);
  openForRayRef.current = openForRay;

  useEffect(() => {
    return editor.pointer.register({
      id: "viewport-context-menu",
      layer: "default",
      onContextMenu(sample) {
        openForRayRef.current(sample.clientX, sample.clientY, sample.ray?.() ?? null);
        return true;
      },
    });
  }, [editor]);

  const onStagePointerDown = useCallback((_e: PointerEvent<HTMLElement>) => {}, []);
  const onStageContextMenu = useCallback((_e: MouseEvent<HTMLElement>) => {}, []);

  return { onStagePointerDown, onStageContextMenu };
}
