// Showcase specialization of `PointerRouter<InteractionKind>` from `fast-mesh-wasm/editor`.
// Binds `activeOwner` to `AppState`'s `InteractionController` priority rules and exposes
// showcase-specific helpers (`activeOwners`, `getMask`, `getCapabilities`, `dismiss`, `disarmForGizmoMode`).
import { PointerRouter } from "fast-mesh-wasm/editor";
import type { AppSnapshot, AppState } from "../app/state/app-state";
import {
  disarmForGizmoMode,
  dismissActiveInteraction,
  getActiveInteraction,
  getActiveInteractions,
  getInteractionCapabilities,
  getInteractionMask,
  type InteractionCapabilities,
  type InteractionKind,
} from "../app/ux/interaction-controller";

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

  /** Disarms pointer-exclusive tools when switching to a transform gizmo mode (T/R/S). */
  disarmForGizmoMode(): void {
    disarmForGizmoMode(this.#state);
  }
}
