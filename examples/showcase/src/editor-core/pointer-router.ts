// Showcase specialization of `PointerRouter<InteractionKind>` from `fast-mesh-wasm/editor`.
// Reads `EditorTools` and `EditorWorkspace` directly (zero `app/` imports) and owns
// the declarative `modal`, `handles`, and `scene` `InputGroup`s.
import { InputGroup, PointerRouter } from "fast-mesh-wasm/editor";
import {
  applyWorkspaceTarget,
  disarmForGizmoMode,
  dismissActiveInteraction,
  dismissInteractionKind,
  getActiveInteraction,
  getActiveInteractions,
  getInteractionCapabilities,
  getInteractionCapabilitiesFromMask,
  getInteractionMask,
  getInteractionWorkspaceTarget,
  type InteractionCapabilities,
  type InteractionKind,
  type WorkspaceTarget,
} from "./interaction-controller";
import type { EditorTools, EditorToolsSnapshot } from "./state/editor-tools";
import type { EditorWorkspace } from "./state/editor-workspace";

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

export { getInteractionCapabilitiesFromMask, getInteractionMask };
export type { InteractionCapabilities, InteractionKind, WorkspaceTarget };

export class ShowcasePointerRouter extends PointerRouter<InteractionKind> {
  readonly modal: InputGroup<ModalInputSlot, InteractionKind>;
  readonly handles: InputGroup<HandleInputSlot, InteractionKind>;
  readonly scene: InputGroup<SceneInputSlot, InteractionKind>;
  readonly #toolState: EditorTools;
  readonly #workspace: EditorWorkspace;

  constructor(toolState: EditorTools, workspace: EditorWorkspace) {
    super(() => getActiveInteraction(toolState.getSnapshot()));
    this.#toolState = toolState;
    this.#workspace = workspace;
    this.modal = new InputGroup<ModalInputSlot, InteractionKind>({
      id: "showcase-modal",
      layer: "modal",
      slots: MODAL_INPUT_SLOTS,
    });
    this.handles = new InputGroup<HandleInputSlot, InteractionKind>({
      id: "showcase-handles",
      layer: "handle",
      slots: HANDLE_INPUT_SLOTS,
    });
    this.scene = new InputGroup<SceneInputSlot, InteractionKind>({
      id: "showcase-scene",
      layer: "default",
      slots: SCENE_INPUT_SLOTS,
    });
    this.modal.attach(this);
    this.handles.attach(this);
    this.scene.attach(this);
  }

  override dispose(): void {
    super.dispose();
    this.modal.dispose();
    this.handles.dispose();
    this.scene.dispose();
  }

  get activeOwners(): readonly InteractionKind[] {
    return getActiveInteractions(this.#toolState.getSnapshot());
  }

  getMask(snap: EditorToolsSnapshot = this.#toolState.getSnapshot()): number {
    return getInteractionMask(snap);
  }

  getCapabilities(snap: EditorToolsSnapshot = this.#toolState.getSnapshot()): InteractionCapabilities {
    return getInteractionCapabilities(snap);
  }

  /** Dismisses the highest-priority active viewport interaction (Escape key). */
  dismiss(): boolean {
    return dismissActiveInteraction(this.#toolState);
  }

  /** Dismisses a specific active viewport interaction kind if currently armed. */
  dismissKind(kind: InteractionKind): boolean {
    return dismissInteractionKind(this.#toolState, kind);
  }

  /** Disarms pointer-exclusive tools when switching to a transform gizmo mode (T/R/S). */
  disarmForGizmoMode(): void {
    disarmForGizmoMode(this.#toolState);
  }

  /** Resolves the contextual workspace target for the active interaction (or a specific kind). */
  getWorkspaceTarget(kind?: InteractionKind): WorkspaceTarget | null {
    return getInteractionWorkspaceTarget(this.#toolState.getSnapshot(), kind);
  }

  /** Applies a contextual workspace target to the editor workspace. */
  applyWorkspaceTarget(target: WorkspaceTarget): void {
    applyWorkspaceTarget(this.#workspace, target);
  }
}
