// Headless 3D pointer & interaction router.
// Provides:
// - Layered priority dispatch (`modal` > `handle` > `default`) with legacy `bind(owner, fn)` support
// - Synchronous `"capture"` and deferred/async `ctx.claimCapture()` for Worker BVH raycasts
// - Normalized `Tap`, `Wheel`, and `ContextMenu` dispatch
// - Automatic `NavigationLock` acquisition during active pointer capture
// - Drag/stroke guards (`dragging`, `stroking`, `strokeLanding`, `afterStroke`)
// Zero React, DOM, Three.js, or WebAssembly glue imports.
import type { Vec3 } from "../api.js";
import { reportListenerError } from "../core.js";
import type { NavigationLock, ReleaseLock } from "./navigation-lock.js";

/** Lifecycle phase of a pointer sample. */
export type PointerPhase = "down" | "move" | "up" | "cancel" | "leave";

/** World-space ray computed lazily from the active viewport camera. */
export interface PointerRay {
  readonly origin: Readonly<Vec3>;
  readonly direction: Readonly<Vec3>;
}

/** CSS pixel bounding box of the viewport surface. */
export interface ViewportRect {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

/** Framework-agnostic pointer event payload. */
export interface PointerSample {
  readonly phase: PointerPhase;
  readonly clientX: number;
  readonly clientY: number;
  readonly button: number;
  readonly shiftKey: boolean;
  readonly pointerType: string;
  readonly pointerId?: number;
  readonly buttons?: number;
  readonly ctrlKey?: boolean;
  readonly altKey?: boolean;
  readonly metaKey?: boolean;
  readonly isExtraFinger?: boolean;
  readonly viewportRect?: ViewportRect;
  /** Lazily evaluates the 3D world ray through `(clientX, clientY)` when needed. */
  readonly ray?: () => PointerRay | null;
}

/** Normalized click/tap sample fired on pointer release within tap slop. */
export interface TapSample extends Omit<PointerSample, "phase"> {
  readonly downX: number;
  readonly downY: number;
}

/** Framework-agnostic wheel sample. */
export interface WheelSample {
  readonly clientX: number;
  readonly clientY: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly ctrlKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
  readonly metaKey: boolean;
}

/** Normalized context-menu sample (fired only when a right-click was not a pan drag). */
export interface ContextMenuSample {
  readonly clientX: number;
  readonly clientY: number;
  readonly shiftKey: boolean;
  readonly viewportRect?: ViewportRect;
  readonly ray?: () => PointerRay | null;
}

/** Dispatch priority tier: modal tools > 3D handles > default viewport behaviors. */
export type InteractionLayer = "modal" | "handle" | "default";

/**
 * Result returned by an interaction handler's `onPointer`:
 * - `false` / `void` / `"pass"`: not handled, continue down the chain
 * - `true` / `"consume"`: handled, stop propagation without starting capture
 * - `"capture"`: handled, exclusively capture `pointerId` until release & lock camera navigation
 */
export type PointerDecision = "pass" | "consume" | "capture";

/** Reason an active pointer capture was forcibly revoked. */
export type CaptureLostReason = "cancel" | "multitouch" | "owner-changed" | "unregister" | "dispose";

/** Snapshot of the currently captured pointer gesture. */
export interface PointerCaptureInfo {
  readonly pointerId: number;
  readonly handlerId: string;
  /** `true` when claimed asynchronously after `pointerdown` via `ctx.claimCapture()`. */
  readonly deferred: boolean;
}

/** Per-event control surface passed to `InteractionHandler.onPointer`. */
export interface PointerDispatchContext {
  /** `true` when this handler currently holds capture for this `pointerId`. */
  readonly isCaptured: boolean;
  /**
   * Claims exclusive capture for this `pointerId` asynchronously (e.g. after a
   * Worker BVH raycast resolves). Returns `true` if the pointer is still active
   * and no other handler holds capture. Automatically acquires `NavigationLock`
   * and suppresses tap dispatch for this press.
   */
  claimCapture(): boolean;
  /** Releases capture if currently held by this handler. */
  releaseCapture(): void;
  /** Prevents `onTap` from firing when this `pointerId` is released. */
  suppressTap(): void;
  /** Returns `true` while this `pointerId` is still pressed down. */
  isPointerActive(): boolean;
}

/** Declarative layered interaction handler registered on {@link PointerRouter}. */
export interface InteractionHandler<TOwner extends string = string> {
  readonly id: string;
  readonly layer: InteractionLayer;
  /** Higher values run earlier within the same layer (default: `0`). */
  readonly priority?: number;
  /**
   * When defined, this handler only receives events while `router.activeOwner === owner`.
   * Omit for owner-independent handlers (such as 3D handles or default mesh selection).
   */
  readonly owner?: TOwner | null;
  /** Optional dynamic guard evaluated before dispatch. */
  readonly enabled?: () => boolean;
  /** Whether holding pointer capture locks camera navigation (default: `true`). */
  readonly locksNavigation?: boolean;
  onPointer?(sample: PointerSample, ctx: PointerDispatchContext): PointerDecision | boolean | void;
  onTap?(sample: TapSample): boolean | void;
  onWheel?(sample: WheelSample): boolean | void;
  onContextMenu?(sample: ContextMenuSample): boolean | void;
  onCaptureLost?(reason: CaptureLostReason): void;
}

/** Return `true` to consume the pointer event and suppress default mesh selection. */
export type PointerHandler = (sample: PointerSample) => boolean | void;

const LAYER_RANK: Readonly<Record<InteractionLayer, number>> = {
  modal: 0,
  handle: 1,
  default: 2,
};

interface RegisteredHandler<TOwner extends string> {
  readonly order: number;
  readonly handler: InteractionHandler<TOwner>;
  readonly cleanupSignal?: () => void;
}

interface ActiveCapture<TOwner extends string> {
  readonly pointerId: number;
  readonly entry: RegisteredHandler<TOwner>;
  readonly deferred: boolean;
  readonly releaseLock: ReleaseLock;
}

interface ListenerEntry<T> {
  readonly listener: T;
  readonly cleanupSignal?: () => void;
}

function normalizeDecision(result: PointerDecision | boolean | void): PointerDecision {
  if (result === "capture" || result === "consume" || result === "pass") {
    return result;
  }
  return result === true ? "consume" : "pass";
}

/**
 * Routes pointer, tap, wheel, and context-menu events through a layered priority
 * chain (`modal` > `handle` > `default`), manages pointer capture + `NavigationLock`,
 * and coordinates drag/brush-stroke state with history commands.
 */
export class PointerRouter<TOwner extends string = string> {
  readonly #getActiveOwner: () => TOwner | null;
  readonly #handlers = new Set<RegisteredHandler<TOwner>>();
  readonly #dragListeners = new Set<ListenerEntry<(dragging: boolean) => void>>();
  readonly #captureListeners = new Set<ListenerEntry<(capture: PointerCaptureInfo | null) => void>>();
  readonly #activePointers = new Set<number>();
  readonly #suppressedTaps = new Set<number>();
  #navigationLock: NavigationLock | null = null;
  #capture: ActiveCapture<TOwner> | null = null;
  #nextOrder = 1;
  #dragging = false;
  #stroking = false;
  #strokeLanding: Promise<void> | null = null;
  #disposed = false;

  constructor(getActiveOwner: () => TOwner | null = () => null, navigationLock: NavigationLock | null = null) {
    this.#getActiveOwner = getActiveOwner;
    this.#navigationLock = navigationLock;
  }

  get activeOwner(): TOwner | null {
    return this.#getActiveOwner();
  }

  get activeCapture(): PointerCaptureInfo | null {
    if (this.#capture === null) {
      return null;
    }
    return {
      pointerId: this.#capture.pointerId,
      handlerId: this.#capture.entry.handler.id,
      deferred: this.#capture.deferred,
    };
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

  /** Connects a {@link NavigationLock} so active pointer captures automatically pause camera navigation. */
  attachNavigationLock(lock: NavigationLock | null): void {
    this.#navigationLock = lock;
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
    return this.#addListener(this.#dragListeners, listener, signal);
  }

  /** Subscribes to active pointer capture transitions (including deferred `claimCapture()`). */
  onCaptureChange(listener: (capture: PointerCaptureInfo | null) => void, signal?: AbortSignal): () => void {
    return this.#addListener(this.#captureListeners, listener, signal);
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

  /**
   * Registers a layered {@link InteractionHandler} (supports `modal` / `handle` / `default`,
   * tap, wheel, context menu, and sync/async pointer capture).
   */
  register(handler: InteractionHandler<TOwner>, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    const unregister = () => {
      if (!this.#handlers.delete(entry)) {
        return;
      }
      entry.cleanupSignal?.();
      if (this.#capture?.entry === entry) {
        this.#endCapture("unregister", true);
      }
    };
    const entry: RegisteredHandler<TOwner> = {
      order: this.#nextOrder++,
      handler,
      cleanupSignal: signal ? () => signal.removeEventListener("abort", unregister) : undefined,
    };
    signal?.addEventListener("abort", unregister, { once: true });
    this.#handlers.add(entry);
    return unregister;
  }

  /** Legacy helper: registers a modal pointer handler scoped to `owner` (or `null` for idle mode). */
  bind(owner: TOwner | null, handler: PointerHandler, signal?: AbortSignal): () => void {
    return this.register(
      {
        id: `bind:${owner ?? "idle"}`,
        layer: "modal",
        owner,
        onPointer: (sample) => handler(sample),
      },
      signal,
    );
  }

  /** Returns `true` if tap dispatch has been suppressed for `pointerId` (e.g. captured or consumed). */
  isTapSuppressed(pointerId = 0): boolean {
    return this.#suppressedTaps.has(pointerId);
  }

  /** Forcibly cancels any active pointer capture and notifies the owner via `onCaptureLost`. */
  cancelActiveCapture(reason: CaptureLostReason = "cancel"): void {
    if (this.#capture !== null) {
      this.#endCapture(reason, true);
    }
  }

  /**
   * Routes a pointer sample through the active capture (if matching `pointerId`)
   * or the ordered handler chain, returning `"pass" | "consume" | "capture"`.
   */
  dispatchPointer(sample: PointerSample): PointerDecision {
    if (this.#disposed) {
      return "pass";
    }
    const pointerId = sample.pointerId ?? 0;

    if (sample.phase === "down") {
      this.#activePointers.add(pointerId);
      this.#suppressedTaps.delete(pointerId);
    } else if (sample.phase === "up" || sample.phase === "cancel") {
      this.#activePointers.delete(pointerId);
    }

    // Active capture owns all move/up/cancel events for its pointerId.
    if (this.#capture !== null && this.#capture.pointerId === pointerId && sample.phase !== "down") {
      const captured = this.#capture;
      const ctx = this.#makeContext(pointerId, captured.entry);
      let decision: PointerDecision = "consume";
      if (captured.entry.handler.onPointer !== undefined) {
        try {
          const raw = captured.entry.handler.onPointer(sample, ctx);
          decision = normalizeDecision(raw);
          if (decision === "pass") {
            decision = "consume";
          }
        } catch (err) {
          reportListenerError(err);
        }
      }
      if (sample.phase === "up" || sample.phase === "cancel") {
        this.#endCapture(sample.phase === "cancel" ? "cancel" : null, false);
      }
      return decision;
    }

    const owner = this.activeOwner;
    for (const entry of this.#orderedHandlers()) {
      if (!this.#isEligible(entry, owner) || entry.handler.onPointer === undefined) {
        continue;
      }
      const ctx = this.#makeContext(pointerId, entry);
      let decision: PointerDecision = "pass";
      try {
        decision = normalizeDecision(entry.handler.onPointer(sample, ctx));
      } catch (err) {
        reportListenerError(err);
        continue;
      }
      if (decision === "capture") {
        if (sample.phase === "down" || this.#activePointers.has(pointerId)) {
          this.#beginCapture(pointerId, entry, false);
        }
        this.#suppressedTaps.add(pointerId);
        return "capture";
      }
      if (decision === "consume") {
        if (sample.phase === "down") {
          this.#suppressedTaps.add(pointerId);
        }
        return "consume";
      }
    }

    return "pass";
  }

  /** Routes a pointer sample and returns `true` when consumed or captured. */
  dispatch(sample: PointerSample): boolean {
    return this.dispatchPointer(sample) !== "pass";
  }

  /** Routes a normalized tap/click sample to the highest-priority eligible `onTap` handler. */
  dispatchTap(sample: TapSample): boolean {
    if (this.#disposed) {
      return false;
    }
    const pointerId = sample.pointerId ?? 0;
    if (this.#suppressedTaps.delete(pointerId)) {
      return false;
    }
    const owner = this.activeOwner;
    for (const entry of this.#orderedHandlers()) {
      if (!this.#isEligible(entry, owner) || entry.handler.onTap === undefined) {
        continue;
      }
      try {
        if (entry.handler.onTap(sample) === true) {
          return true;
        }
      } catch (err) {
        reportListenerError(err);
      }
    }
    return false;
  }

  /** Routes a wheel event to the highest-priority eligible `onWheel` handler. */
  dispatchWheel(sample: WheelSample): boolean {
    if (this.#disposed) {
      return false;
    }
    const owner = this.activeOwner;
    for (const entry of this.#orderedHandlers()) {
      if (!this.#isEligible(entry, owner) || entry.handler.onWheel === undefined) {
        continue;
      }
      try {
        if (entry.handler.onWheel(sample) === true) {
          return true;
        }
      } catch (err) {
        reportListenerError(err);
      }
    }
    return false;
  }

  /** Routes a context-menu event (non-drag right-click) to the highest-priority eligible handler. */
  dispatchContextMenu(sample: ContextMenuSample): boolean {
    if (this.#disposed) {
      return false;
    }
    const owner = this.activeOwner;
    for (const entry of this.#orderedHandlers()) {
      if (!this.#isEligible(entry, owner) || entry.handler.onContextMenu === undefined) {
        continue;
      }
      try {
        if (entry.handler.onContextMenu(sample) === true) {
          return true;
        }
      } catch (err) {
        reportListenerError(err);
      }
    }
    return false;
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    if (this.#capture !== null) {
      this.#endCapture("dispose", true);
    }
    for (const entry of [...this.#handlers]) {
      entry.cleanupSignal?.();
    }
    this.#handlers.clear();
    for (const d of [...this.#dragListeners]) {
      d.cleanupSignal?.();
    }
    this.#dragListeners.clear();
    for (const c of [...this.#captureListeners]) {
      c.cleanupSignal?.();
    }
    this.#captureListeners.clear();
    this.#activePointers.clear();
    this.#suppressedTaps.clear();
    this.#navigationLock = null;
    this.#dragging = false;
    this.#stroking = false;
    this.#strokeLanding = null;
  }

  #addListener<T>(set: Set<ListenerEntry<T>>, listener: T, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    const off = () => {
      set.delete(entry);
      entry.cleanupSignal?.();
    };
    const entry: ListenerEntry<T> = {
      listener,
      cleanupSignal: signal ? () => signal.removeEventListener("abort", off) : undefined,
    };
    set.add(entry);
    signal?.addEventListener("abort", off, { once: true });
    return off;
  }

  #orderedHandlers(): RegisteredHandler<TOwner>[] {
    return [...this.#handlers].sort((a, b) => {
      const layerDiff = LAYER_RANK[a.handler.layer] - LAYER_RANK[b.handler.layer];
      if (layerDiff !== 0) {
        return layerDiff;
      }
      const prioDiff = (b.handler.priority ?? 0) - (a.handler.priority ?? 0);
      if (prioDiff !== 0) {
        return prioDiff;
      }
      return a.order - b.order;
    });
  }

  #isEligible(entry: RegisteredHandler<TOwner>, activeOwner: TOwner | null): boolean {
    if (entry.handler.owner !== undefined && entry.handler.owner !== activeOwner) {
      return false;
    }
    if (entry.handler.enabled !== undefined) {
      try {
        return entry.handler.enabled();
      } catch (err) {
        reportListenerError(err);
        return false;
      }
    }
    return true;
  }

  #makeContext(pointerId: number, entry: RegisteredHandler<TOwner>): PointerDispatchContext {
    return {
      isCaptured: this.#capture?.entry === entry && this.#capture.pointerId === pointerId,
      claimCapture: () => {
        if (
          this.#disposed ||
          !this.#activePointers.has(pointerId) ||
          !this.#handlers.has(entry) ||
          this.#capture !== null
        ) {
          return false;
        }
        if (!this.#isEligible(entry, this.activeOwner)) {
          return false;
        }
        this.#beginCapture(pointerId, entry, true);
        this.#suppressedTaps.add(pointerId);
        return true;
      },
      releaseCapture: () => {
        if (this.#capture?.entry === entry && this.#capture.pointerId === pointerId) {
          this.#endCapture(null, false);
        }
      },
      suppressTap: () => {
        this.#suppressedTaps.add(pointerId);
      },
      isPointerActive: () => !this.#disposed && this.#activePointers.has(pointerId),
    };
  }

  #beginCapture(pointerId: number, entry: RegisteredHandler<TOwner>, deferred: boolean): void {
    if (this.#capture !== null) {
      this.#endCapture("cancel", true);
    }
    const releaseLock =
      entry.handler.locksNavigation !== false && this.#navigationLock !== null
        ? this.#navigationLock.acquire(`pointer:${entry.handler.id}`)
        : () => {};
    this.#capture = { pointerId, entry, deferred, releaseLock };
    this.#emitCapture({
      pointerId,
      handlerId: entry.handler.id,
      deferred,
    });
  }

  #endCapture(reason: CaptureLostReason | null, notifyLost: boolean): void {
    const prev = this.#capture;
    if (prev === null) {
      return;
    }
    this.#capture = null;
    try {
      prev.releaseLock();
    } catch (err) {
      reportListenerError(err);
    }
    this.#emitCapture(null);
    if (notifyLost && reason !== null && prev.entry.handler.onCaptureLost !== undefined) {
      try {
        prev.entry.handler.onCaptureLost(reason);
      } catch (err) {
        reportListenerError(err);
      }
    }
  }

  #emitCapture(info: PointerCaptureInfo | null): void {
    for (const entry of [...this.#captureListeners]) {
      try {
        entry.listener(info);
      } catch (err) {
        reportListenerError(err);
      }
    }
  }
}
