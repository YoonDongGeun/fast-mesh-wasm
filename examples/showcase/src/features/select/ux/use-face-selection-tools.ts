// The face selection tools' pointer handling (#233): box and lasso drags
// publish the 2D marquee and select by screen shape on release, the brush
// paints sphere dabs along the stroke, and crease and shell select from a
// seed triangle under the press.
// Routed through `editor.pointer.modal` (`"faceSelect"` slot, `owner: "wave6Select"`):
// capture automatically locks camera navigation via `NavigationLock`.
import type { PointerRay, ViewportRect } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import { useEffect, useRef } from "react";
import type * as THREE from "three";
import { useEditor } from "../../../editor-core/react";
import type { Item, Wave6SelectState } from "../../../editor-core/state/types";
import { useInputSlot } from "../../../viewport/ux/use-viewport-interaction";
import { setFaceSelectionMarquee } from "./face-selection-marquee";
import {
  applyScreenFaceSelection,
  raycastVisibleItem,
  resolveActiveSelectItem,
  writeMeshFaceSelection,
} from "./face-selection-ops";
import { combineFaceSelection, EMPTY_U32 } from "./face-sets";
import {
  boxShapeFromPixels,
  buildScreenSelectOptions,
  clientToLocalPixels,
  lassoShapeFromPixels,
  rayFromClient,
} from "./screen-select";

/** A lasso only records a new point once the pointer has moved this far (in pixels). */
const LASSO_MIN_STEP_PX = 3;

type DragState =
  | {
      kind: "box";
      item: Item;
      rect: ViewportRect;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
    }
  | {
      kind: "lasso";
      item: Item;
      rect: ViewportRect;
      points: [number, number][];
    }
  | {
      kind: "brush";
      preSelectionByItemId: Map<number, Uint32Array>;
      touchedByItemId: Map<number, Set<number>>;
    }
  | {
      kind: "seed";
      tool: "crease" | "shell";
    };

/**
 * Registers the armed face-selection tool on `editor.pointer.modal` (`"faceSelect"` slot).
 * Disarming or losing capture clears the marquee and releases camera navigation.
 */
export function useFaceSelectionTools(
  store: SceneStore,
  camera: THREE.Camera,
  gl: THREE.WebGLRenderer,
  activeTool: Wave6SelectState["activeTool"],
): void {
  const { document, toolState, pointer } = useEditor();
  const dragRef = useRef<DragState | null>(null);
  const brushBusyRef = useRef(false);
  const queuedBrushRef = useRef<{ clientX: number; clientY: number; ray: PointerRay | null } | null>(null);

  const finishGesture = () => {
    dragRef.current = null;
    queuedBrushRef.current = null;
    setFaceSelectionMarquee(null);
  };

  useEffect(() => {
    if (!activeTool) {
      finishGesture();
    }
    return () => {
      finishGesture();
    };
  }, [activeTool]);

  const resolveRay = (clientX: number, clientY: number, ray: PointerRay | null): { origin: [number, number, number]; direction: [number, number, number] } => {
    if (ray !== null) {
      return {
        origin: [ray.origin[0], ray.origin[1], ray.origin[2]],
        direction: [ray.direction[0], ray.direction[1], ray.direction[2]],
      };
    }
    const rect = gl.domElement.getBoundingClientRect();
    return rayFromClient(camera, clientX, clientY, rect);
  };

  const runBrushDab = async (
    clientX: number,
    clientY: number,
    ray: PointerRay | null,
    brushDrag: Extract<DragState, { kind: "brush" }>,
  ) => {
    if (brushBusyRef.current) {
      queuedBrushRef.current = { clientX, clientY, ray };
      return;
    }
    brushBusyRef.current = true;
    try {
      const repair = store.scene.repair;
      if (!repair) {
        return;
      }
      const cfg = toolState.getSnapshot().wave6.select;
      const r = resolveRay(clientX, clientY, ray);
      const picked = await raycastVisibleItem(
        store,
        document.getSnapshot().items,
        r.origin,
        r.direction,
        cfg.backfaceCull,
      );
      if (!picked) {
        return;
      }
      const dabTris = await Promise.resolve(
        repair.selectFacesInSphere(picked.item.mesh, picked.hit.point, cfg.brushRadius),
      );
      let pre = brushDrag.preSelectionByItemId.get(picked.item.id);
      if (!pre) {
        pre = toolState.getSnapshot().wave6.select.selectedByMesh[picked.item.id] ?? EMPTY_U32;
        brushDrag.preSelectionByItemId.set(picked.item.id, pre);
      }
      let touched = brushDrag.touchedByItemId.get(picked.item.id);
      if (!touched) {
        touched = new Set<number>();
        brushDrag.touchedByItemId.set(picked.item.id, touched);
      }
      for (let i = 0; i < dabTris.length; i++) {
        touched.add(dabTris[i]);
      }
      const strokeUnion = Uint32Array.from(touched);
      const combined = combineFaceSelection(pre, strokeUnion, cfg.combineMode);
      writeMeshFaceSelection(toolState, picked.item.id, combined);
      if (store.getSnapshot().selection !== picked.item.mesh) {
        store.select(picked.item.mesh);
      }
    } finally {
      brushBusyRef.current = false;
      const pending = queuedBrushRef.current;
      queuedBrushRef.current = null;
      if (pending && dragRef.current?.kind === "brush") {
        void runBrushDab(pending.clientX, pending.clientY, pending.ray, dragRef.current);
      }
    }
  };

  const runSeedSelect = async (
    clientX: number,
    clientY: number,
    ray: PointerRay | null,
    tool: "crease" | "shell",
  ) => {
    const repair = store.scene.repair;
    if (!repair) {
      return;
    }
    const cfg = toolState.getSnapshot().wave6.select;
    const r = resolveRay(clientX, clientY, ray);
    const picked = await raycastVisibleItem(
      store,
      document.getSnapshot().items,
      r.origin,
      r.direction,
      cfg.backfaceCull,
    );
    if (!picked) {
      return;
    }
    const incoming =
      tool === "crease"
        ? await Promise.resolve(
            repair.selectByCreaseAngle(
              picked.item.mesh,
              picked.hit.triangle,
              (cfg.creaseAngleDeg * Math.PI) / 180,
            ),
          )
        : await Promise.resolve(repair.selectConnectedShell(picked.item.mesh, picked.hit.triangle));
    const pre = toolState.getSnapshot().wave6.select.selectedByMesh[picked.item.id] ?? EMPTY_U32;
    const combined = combineFaceSelection(pre, incoming, cfg.combineMode);
    writeMeshFaceSelection(toolState, picked.item.id, combined);
    if (store.getSnapshot().selection !== picked.item.mesh) {
      store.select(picked.item.mesh);
    }
  };

  useInputSlot(
    pointer.modal,
    "faceSelect",
    {
      id: "face-selection-tool",
      owner: "wave6Select",
      onPointer(sample, ctx) {
        if (sample.phase === "down") {
          if (sample.button !== 0 || sample.altKey || sample.isExtraFinger) {
            return "pass";
          }
          const tool = toolState.getSnapshot().wave6.select.activeTool;
          if (!tool) {
            return "pass";
          }

          if (tool === "box" || tool === "lasso") {
            const target = resolveActiveSelectItem(document, store);
            if (!target) {
              return "pass";
            }
            const rect = sample.viewportRect ?? gl.domElement.getBoundingClientRect();
            const [x, y] = clientToLocalPixels(sample.clientX, sample.clientY, rect);

            if (tool === "box") {
              dragRef.current = { kind: "box", item: target, rect, x0: x, y0: y, x1: x, y1: y };
              setFaceSelectionMarquee({
                kind: "box",
                x0: x,
                y0: y,
                x1: x,
                y1: y,
                width: rect.width,
                height: rect.height,
              });
            } else {
              dragRef.current = { kind: "lasso", item: target, rect, points: [[x, y]] };
              setFaceSelectionMarquee({
                kind: "lasso",
                points: [[x, y]],
                width: rect.width,
                height: rect.height,
              });
            }
            return "capture";
          }

          if (tool === "brush") {
            const brushDrag: Extract<DragState, { kind: "brush" }> = {
              kind: "brush",
              preSelectionByItemId: new Map(),
              touchedByItemId: new Map(),
            };
            dragRef.current = brushDrag;
            void runBrushDab(sample.clientX, sample.clientY, sample.ray?.() ?? null, brushDrag);
            return "capture";
          }

          if (tool === "crease" || tool === "shell") {
            dragRef.current = { kind: "seed", tool };
            void runSeedSelect(sample.clientX, sample.clientY, sample.ray?.() ?? null, tool);
            return "capture";
          }

          return "pass";
        }

        if (sample.phase === "move" && ctx.isCaptured) {
          const drag = dragRef.current;
          if (!drag) {
            return "consume";
          }
          if (drag.kind === "box") {
            const [x, y] = clientToLocalPixels(sample.clientX, sample.clientY, drag.rect);
            drag.x1 = x;
            drag.y1 = y;
            setFaceSelectionMarquee({
              kind: "box",
              x0: drag.x0,
              y0: drag.y0,
              x1: x,
              y1: y,
              width: drag.rect.width,
              height: drag.rect.height,
            });
            return "consume";
          }
          if (drag.kind === "lasso") {
            const [x, y] = clientToLocalPixels(sample.clientX, sample.clientY, drag.rect);
            const last = drag.points[drag.points.length - 1];
            if (Math.hypot(x - last[0], y - last[1]) >= LASSO_MIN_STEP_PX) {
              drag.points.push([x, y]);
              setFaceSelectionMarquee({
                kind: "lasso",
                points: [...drag.points],
                width: drag.rect.width,
                height: drag.rect.height,
              });
            }
            return "consume";
          }
          if (drag.kind === "brush") {
            void runBrushDab(sample.clientX, sample.clientY, sample.ray?.() ?? null, drag);
          }
          return "consume";
        }

        if ((sample.phase === "up" || sample.phase === "cancel") && ctx.isCaptured) {
          const completed = dragRef.current;
          finishGesture();
          if (sample.phase === "cancel" || completed === null) {
            return "consume";
          }
          const cfg = toolState.getSnapshot().wave6.select;
          const options = buildScreenSelectOptions(camera, cfg.visibleOnly, cfg.backfaceCull, true);

          if (completed.kind === "box") {
            void applyScreenFaceSelection({
              tools: toolState,
              store,
              item: completed.item,
              shape: boxShapeFromPixels(completed.x0, completed.y0, completed.x1, completed.y1, completed.rect),
              options,
              combineMode: cfg.combineMode,
            });
          } else if (completed.kind === "lasso") {
            void applyScreenFaceSelection({
              tools: toolState,
              store,
              item: completed.item,
              shape: lassoShapeFromPixels(completed.points, completed.rect),
              options,
              combineMode: cfg.combineMode,
            });
          }
          return "consume";
        }

        return "pass";
      },
      onCaptureLost() {
        finishGesture();
      },
    },
    { active: activeTool !== null },
  );
}
