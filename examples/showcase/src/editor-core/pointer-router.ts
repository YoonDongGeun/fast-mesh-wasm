// Showcase specialization of `PointerRouter<InteractionKind>` from `fast-mesh-wasm/editor`.
// Reads `EditorTools` and `EditorWorkspace` directly (zero `app/` imports).
import { PointerRouter } from "fast-mesh-wasm/editor";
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

export { getInteractionCapabilitiesFromMask, getInteractionMask };
export type { InteractionCapabilities, InteractionKind, WorkspaceTarget };

export class ShowcasePointerRouter extends PointerRouter<InteractionKind> {
  readonly #toolState: EditorTools;
  readonly #workspace: EditorWorkspace;

  constructor(toolState: EditorTools, workspace: EditorWorkspace) {
    super(() => getActiveInteraction(toolState.getSnapshot()));
    this.#toolState = toolState;
    this.#workspace = workspace;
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
