// Declarative InputGroup slot tables for the showcase viewport and the shared
// view-backed CameraPort adapter. Zero React, DOM, Three.js, or `features/` imports.
import { type CameraPort, InputGroup } from "fast-mesh-wasm/editor";
import type { InteractionKind } from "./interaction-controller";
import type { ShowcasePointerRouter } from "./pointer-router";
import type { EditorView } from "./state/editor-view";
import type { CameraPreset, CameraStep } from "./state/types";

/** Priority-ordered modal tool slots (highest precedence first). */
export const MODAL_INPUT_SLOTS = [
  "deformCage",
  "deformSurface",
  "sculpt",
  "maskPaint",
  "faceSelect",
  "segmentCut",
  "printPrep",
  "landmarkPick",
  "placementPick",
  "surfacePathPick",
  "inspectPick",
  "brushPick",
] as const;

/** Priority-ordered ownerless 3D handle slots (highest precedence first). */
export const HANDLE_INPUT_SLOTS = [
  "planeCut",
  "sectionDrag",
  "sliceDrag",
] as const;

/** Priority-ordered default viewport scene slots (highest precedence first). */
export const SCENE_INPUT_SLOTS = [
  "selectionTap",
  "contextMenu",
  "hoverRay",
] as const;

export type ModalInputSlot = (typeof MODAL_INPUT_SLOTS)[number];
export type HandleInputSlot = (typeof HANDLE_INPUT_SLOTS)[number];
export type SceneInputSlot = (typeof SCENE_INPUT_SLOTS)[number];

/** All declarative InputGroups owned by the headless showcase `Editor`. */
export interface ShowcaseInputs {
  readonly modal: InputGroup<ModalInputSlot, InteractionKind>;
  readonly handles: InputGroup<HandleInputSlot, InteractionKind>;
  readonly scene: InputGroup<SceneInputSlot, InteractionKind>;
  dispose(): void;
}

/** Creates and attaches the 3 showcase InputGroups to `pointer` bound to `lifetime`. */
export function createShowcaseInputs(
  pointer: ShowcasePointerRouter,
  lifetime: AbortSignal,
): ShowcaseInputs {
  const modal = new InputGroup<ModalInputSlot, InteractionKind>({
    id: "showcase-modal",
    layer: "modal",
    slots: MODAL_INPUT_SLOTS,
  });
  const handles = new InputGroup<HandleInputSlot, InteractionKind>({
    id: "showcase-handles",
    layer: "handle",
    slots: HANDLE_INPUT_SLOTS,
  });
  const scene = new InputGroup<SceneInputSlot, InteractionKind>({
    id: "showcase-scene",
    layer: "default",
    slots: SCENE_INPUT_SLOTS,
  });

  modal.attach(pointer, lifetime);
  handles.attach(pointer, lifetime);
  scene.attach(pointer, lifetime);

  return {
    modal,
    handles,
    scene,
    dispose() {
      modal.dispose();
      handles.dispose();
      scene.dispose();
    },
  };
}

/** Adapts `EditorView` camera requests into a `CameraPort` for headless or Three.js use. */
export function createViewCameraPort(view: EditorView): CameraPort<CameraPreset, CameraStep> {
  return {
    focusOn: (mesh, dir) => view.requestFocus(mesh, dir),
    focusBox: (box, dir) => view.requestFocus(null, dir, box),
    resetView: () => view.requestResetView(),
    requestPreset: (preset) => view.requestCameraPreset(preset),
    requestDirection: (dir, up) => view.requestCameraDirection(dir, up),
    requestStep: (step) => view.requestCameraStep(step),
  };
}
