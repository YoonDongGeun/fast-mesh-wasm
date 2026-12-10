// Showcase specialization of `PointerRouter<InteractionKind>` from `fast-mesh-wasm/editor`.
// Single entry point for pointer ownership, interaction capabilities, Escape dismissal,
// gizmo-mode disarming, and contextual workspace targets.
import { PointerRouter } from "fast-mesh-wasm/editor";
import type { AppSnapshot, AppState } from "../app/state/app-state";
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
} from "../app/ux/interaction-controller";

export { getInteractionCapabilitiesFromMask, getInteractionMask };
export type { InteractionCapabilities, InteractionKind, WorkspaceTarget };

export class ShowcasePointerRouter extends PointerRouter<InteractionKind> {
  readonly #state: AppState;

  constructor(state: AppState) {
    super(() => getActiveInteraction(state.getSnapshot()));
    this.#state = state;
  }

  get activeOwners(): readonly InteractionKind[] {
    return getActiveInteractions(this.#state.getSnapshot());
  }

  getMask(snap: AppSnapshot = this.#state.getSnapshot()): number {
    return getInteractionMask(snap);
  }

  getCapabilities(snap: AppSnapshot = this.#state.getSnapshot()): InteractionCapabilities {
    return getInteractionCapabilities(snap);
  }

  /** Dismisses the highest-priority active viewport interaction (Escape key). */
  dismiss(): boolean {
    return dismissActiveInteraction(this.#state);
  }

  /** Dismisses a specific active viewport interaction kind if currently armed. */
  dismissKind(kind: InteractionKind): boolean {
    return dismissInteractionKind(this.#state, kind);
  }

  /** Disarms pointer-exclusive tools when switching to a transform gizmo mode (T/R/S). */
  disarmForGizmoMode(): void {
    disarmForGizmoMode(this.#state);
  }

  /** Resolves the contextual workspace target for the active interaction (or a specific kind). */
  getWorkspaceTarget(kind?: InteractionKind): WorkspaceTarget | null {
    return getInteractionWorkspaceTarget(this.#state.getSnapshot(), kind);
  }

  /** Applies a contextual workspace target to the editor state. */
  applyWorkspaceTarget(target: WorkspaceTarget): void {
    applyWorkspaceTarget(this.#state, target);
  }
}
