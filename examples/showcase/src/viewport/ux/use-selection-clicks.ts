// Clicks on the canvas that no tool took: on a mesh they select it (shift adds
// it), on empty space they clear the selection. Drags, orbits and pinches are
// not clicks. The mesh is found with the engine's BVH, never with three's
// per-triangle raycast.
import type { MeshHandle, Scene } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { useEffect, useRef } from "react";
import { useEditor } from "../../editor-core/react";
import { selectMesh } from "../../shared/domain/selection";
import { raycastVisibleSurface } from "../../engine/ops/surface-raycast";
import { useViewportRuntime } from "./viewport-runtime";

export function useViewportSelectionTap(params: {
  store: SceneStore;
  scene: Scene | WorkerScene;
  select: (mesh: MeshHandle | null) => void;
  volumeMesh: MeshHandle | null;
  ownsPointer: boolean;
  preservesSelectionOnClick: boolean;
}): void {
  const { store, scene, select, volumeMesh, ownsPointer, preservesSelectionOnClick } = params;
  const editor = useEditor();
  const { document: doc } = editor;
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
    const isSurfaceVisible = (mesh: MeshHandle): boolean => {
      if (mesh === stateRef.current.volumeMesh) {
        return false;
      }
      return store.getSnapshot().meshes.get(mesh)?.desired.visible ?? true;
    };

    return editor.pointer.scene.bindSlot("selectionTap", {
      id: "viewport-selection-tap",
      onTap(sample) {
        const cur = stateRef.current;
        if (
          cur.ownsPointer ||
          runtime.dragging ||
          runtime.multiTouch ||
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
              // Only select meshes listed in EditorDocument.items.
              if (doc.getSnapshot().items.some((i) => i.mesh === hit.mesh)) {
                selectMesh(doc, stateRef.current.select, currentSelection, hit.mesh, additive);
              }
              return;
            }
            if (!preserveOnMiss && currentSelection !== null) {
              selectMesh(doc, stateRef.current.select, currentSelection, null, additive);
            }
          })
          .catch(() => {
            // Scene changed meanwhile: drop click safely.
          });
        return true;
      },
    });
  }, [doc, editor, runtime, scene, store]);
}
