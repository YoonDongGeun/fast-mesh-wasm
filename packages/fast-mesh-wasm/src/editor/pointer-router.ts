// Headless 3D pointer & interaction router.
// Provides exclusive pointer handler dispatch keyed by an active interaction owner,
// plus drag/stroke guards (`dragging`, `stroking`, `strokeLanding`, `afterStroke`).
import { reportListenerError } from "../core.js";

/** Lifecycle phase of a pointer sample. */
export type PointerPhase = "down" | "move" | "up" | "cancel";

/** Framework-agnostic pointer event payload. */
export interface PointerSample {
  readonly phase: PointerPhase;
  readonly clientX: number;
  readonly clientY: number;
  readonly button: number;
  readonly shiftKey: boolean;
  readonly pointerType: string;
}

/** Return `true` to consume the pointer event and suppress default mesh selection. */
export type PointerHandler = (sample: PointerSample) => boolean | void;

interface PointerBinding<TOwner extends string> {
  readonly owner: TOwner | null;
  readonly handler: PointerHandler;
  readonly cleanupSignal?: () => void;
}

interface DragListenerEntry {
  readonly listener: (dragging: boolean) => void;
  readonly cleanupSignal?: () => void;
}

/**
 * Routes pointer samples exclusively to handlers bound for the current
 * `activeOwner`, and coordinates drag/brush-stroke state with history commands.
 */
export class PointerRouter<TOwner extends string = string> {
  readonly #getActiveOwner: () => TOwner | null;
  readonly #bindings = new Set<PointerBinding<TOwner>>();
  readonly #dragListeners = new Set<DragListenerEntry>();
  #dragging = false;
  #stroking = false;
  #strokeLanding: Promise<void> | null = null;
  #disposed = false;

  constructor(getActiveOwner: () => TOwner | null = () => null) {
    this.#getActiveOwner = getActiveOwner;
  }

  get activeOwner(): TOwner | null {
    return this.#getActiveOwner();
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
    for (const entry of [...this.#dragListeners]) {
      try {
        entry.listener(dragging);
      } catch (err) {
        reportListenerError(err);
      }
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
    const off = () => {
      this.#dragListeners.delete(entry);
      entry.cleanupSignal?.();
    };
    const entry: DragListenerEntry = {
      listener,
      cleanupSignal: signal ? () => signal.removeEventListener("abort", off) : undefined,
    };
    this.#dragListeners.add(entry);
    signal?.addEventListener("abort", off, { once: true });
    return off;
  }

  /**
   * Runs a history command unless a brush stroke is currently held down (ignored).
   * Once released, waits for any in-flight `strokeLanding` promise before running.
   */
  afterStroke(run: () => void): void {
    if (this.#disposed || this.#stroking) {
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

  /** Registers a pointer handler scoped to a specific `owner` (or `null` for idle mode). */
  bind(owner: TOwner | null, handler: PointerHandler, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    const unbind = () => {
      this.#bindings.delete(binding);
      binding.cleanupSignal?.();
    };
    const binding: PointerBinding<TOwner> = {
      owner,
      handler,
      cleanupSignal: signal ? () => signal.removeEventListener("abort", unbind) : undefined,
    };
    signal?.addEventListener("abort", unbind, { once: true });
    this.#bindings.add(binding);
    return unbind;
  }

  /** Routes a pointer sample exclusively to handlers matching `activeOwner`. */
  dispatch(sample: PointerSample): boolean {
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

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const b of [...this.#bindings]) {
      b.cleanupSignal?.();
    }
    this.#bindings.clear();
    for (const d of [...this.#dragListeners]) {
      d.cleanupSignal?.();
    }
    this.#dragListeners.clear();
    this.#dragging = false;
    this.#stroking = false;
    this.#strokeLanding = null;
  }
}
