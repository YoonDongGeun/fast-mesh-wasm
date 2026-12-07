// Headless pointer & input arbiter owned by EditorCore.
// Unifies InteractionController capabilities, exclusive tool pointer bindings,
// and stroke/drag runtime guards (`afterStroke`, `dragging`, `stroking`) so
// editor commands no longer need to reach directly into the module-global `view`.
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

export type PointerPhase = "down" | "move" | "up" | "cancel";

export interface EditorPointerSample {
  readonly phase: PointerPhase;
  readonly clientX: number;
  readonly clientY: number;
  readonly button: number;
  readonly shiftKey: boolean;
  readonly pointerType: string;
}

/** Return `true` to claim/consume the pointer event and suppress default viewport selection. */
export type PointerHandler = (sample: EditorPointerSample) => boolean | void;

interface PointerBinding {
  readonly owner: InteractionKind | null;
  readonly handler: PointerHandler;
  readonly cleanupSignal?: () => void;
}

export class EditorInput {
  readonly #state: AppState;
  readonly #bindings = new Set<PointerBinding>();
  readonly #dragListeners = new Set<(dragging: boolean) => void>();
  #dragging = false;
  #stroking = false;
  #strokeLanding: Promise<void> | null = null;
  #disposed = false;

  constructor(state: AppState) {
    this.#state = state;
  }

  get activeOwner(): InteractionKind | null {
    return getActiveInteraction(this.#state.getSnapshot());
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

  get dragging(): boolean {
    return this.#dragging;
  }

  get stroking(): boolean {
    return this.#stroking;
  }

  get strokeLanding(): Promise<void> | null {
    return this.#strokeLanding;
  }

  setDragging(dragging: boolean): void {
    if (this.#dragging === dragging) {
      return;
    }
    this.#dragging = dragging;
    for (const listener of [...this.#dragListeners]) {
      listener(dragging);
    }
  }

  setStroking(stroking: boolean, landing: Promise<void> | null = this.#strokeLanding): void {
    this.#stroking = stroking;
    this.#strokeLanding = landing;
  }

  onDragChange(listener: (dragging: boolean) => void, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    this.#dragListeners.add(listener);
    const off = () => {
      this.#dragListeners.delete(listener);
      signal?.removeEventListener("abort", off);
    };
    signal?.addEventListener("abort", off, { once: true });
    return off;
  }

  /**
   * Runs a history action unless a stroke's button is currently down (ignored).
   * Once released, waits for any in-flight `strokeLanding` promise before running.
   */
  afterStroke(run: () => void): void {
    if (this.#stroking) {
      return;
    }
    if (this.#strokeLanding !== null) {
      const pending = this.#strokeLanding;
      void pending.then(() => {
        if (this.#strokeLanding === pending) {
          this.#strokeLanding = null;
        }
        this.afterStroke(run);
      });
      return;
    }
    run();
  }

  /**
   * Registers a pointer handler scoped to an `InteractionKind` (or `null` for idle mode).
   * Only bindings matching the active interaction owner receive dispatched pointer samples.
   */
  bindPointer(owner: InteractionKind | null, handler: PointerHandler, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    const unbind = () => {
      this.#bindings.delete(binding);
      binding.cleanupSignal?.();
    };
    const binding: PointerBinding = {
      owner,
      handler,
      cleanupSignal: signal ? () => signal.removeEventListener("abort", unbind) : undefined,
    };
    signal?.addEventListener("abort", unbind, { once: true });
    this.#bindings.add(binding);
    return unbind;
  }

  /**
   * Dispatches a normalized pointer sample exclusively to bindings matching `activeOwner`.
   * Returns `true` if any matching handler claimed the event.
   */
  dispatchPointer(sample: EditorPointerSample): boolean {
    if (this.#disposed) {
      return false;
    }
    const owner = this.activeOwner;
    for (const binding of [...this.#bindings]) {
      if (binding.owner === owner && binding.handler(sample) === true) {
        return true;
      }
    }
    return false;
  }

  /** Dismisses the highest-priority active viewport interaction (Escape semantics). */
  dismiss(): boolean {
    return dismissActiveInteraction(this.#state);
  }

  /** Disarms pointer-exclusive tools when switching to a transform gizmo mode (T/R/S). */
  disarmForGizmoMode(): void {
    disarmForGizmoMode(this.#state);
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const b of [...this.#bindings]) {
      b.cleanupSignal?.();
    }
    this.#bindings.clear();
    this.#dragListeners.clear();
    this.#dragging = false;
    this.#stroking = false;
    this.#strokeLanding = null;
  }
}
