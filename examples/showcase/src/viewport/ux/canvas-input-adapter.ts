// Single DOM-to-PointerRouter input adapter for a 3D viewport canvas.
// Centralizes:
// - Per-viewport FingerTracker (true multi-viewport touch isolation)
// - Capture-phase pointer routing ahead of TrackballControls / TransformControls
// - Consistent Tap vs Drag recognition (pointer-type aware slop)
// - Lazy 3D world-ray evaluation (zero cost when handlers don't need a ray)
// - Wheel and non-drag ContextMenu dispatch
import type {
  ContextMenuSample,
  PointerCaptureInfo,
  PointerPhase,
  PointerRay,
  PointerRouter,
  PointerSample,
  TapSample,
  ViewportRect,
  WheelSample,
} from "fast-mesh-wasm/editor";
import * as THREE from "three";
import { rayThroughPointer } from "./surface-raycast";
import { FingerTracker, tapSlop } from "./touch";

const DEFAULT_TAP_SLOP_PX = 5;
const RIGHT_CLICK_SLOP_PX = 5;

interface TrackedPress {
  readonly x: number;
  readonly y: number;
  readonly button: number;
  readonly pointerType: string;
  moved: boolean;
  /** The last that was heard of the pointer. */
  last: PointerEvent;
  /** A handler has kept the press from the camera controls. */
  kept: boolean;
}

export interface CanvasInputAdapterOptions {
  readonly canvas: HTMLCanvasElement;
  readonly getCamera: () => THREE.Camera | null;
  readonly router: PointerRouter;
  /** Mouse tap slop in CSS pixels (touch always uses `tapSlop`'s touch threshold). */
  readonly tapSlopPx?: number;
  /** Invoked when a deferred async `claimCapture()` acquires control mid-press. */
  readonly onDeferredCapture?: (info: PointerCaptureInfo) => void;
  /** Hears of the finger the camera controls do not know of, when a second one is about to make it a pinch. */
  readonly onFingerFreed?: (finger: PointerEvent) => void;
}

function safeSetPointerCapture(el: HTMLCanvasElement, pointerId: number): void {
  try {
    el.setPointerCapture?.(pointerId);
  } catch {
    // Ignored for synthetic events or headless/jsdom environments.
  }
}

function safeReleasePointerCapture(el: HTMLCanvasElement, pointerId: number): void {
  try {
    if (typeof el.hasPointerCapture === "function" && !el.hasPointerCapture(pointerId)) {
      return;
    }
    el.releasePointerCapture?.(pointerId);
  } catch {
    // Ignored when capture was already released.
  }
}

export class CanvasInputAdapter {
  readonly #canvas: HTMLCanvasElement;
  readonly #getCamera: () => THREE.Camera | null;
  readonly #router: PointerRouter;
  readonly #tapSlopPx: number;
  readonly #onDeferredCapture?: (info: PointerCaptureInfo) => void;
  readonly #onFingerFreed?: (finger: PointerEvent) => void;
  readonly #fingers = new FingerTracker();
  readonly #raycaster = new THREE.Raycaster();
  readonly #downMap = new Map<number, TrackedPress>();
  #rightDown: { x: number; y: number } | null = null;
  #pendingTap: { pointerId: number; tap: TapSample } | null = null;
  #capturedPointerId: number | null = null;
  #capturedDeferred = false;
  #offCapture: (() => void) | null = null;
  #disposed = false;

  constructor(options: CanvasInputAdapterOptions) {
    this.#canvas = options.canvas;
    this.#getCamera = options.getCamera;
    this.#router = options.router;
    this.#tapSlopPx = options.tapSlopPx ?? DEFAULT_TAP_SLOP_PX;
    this.#onDeferredCapture = options.onDeferredCapture;
    this.#onFingerFreed = options.onFingerFreed;

    this.#offCapture = this.#router.onCaptureChange((info) => {
      if (info !== null) {
        this.#capturedPointerId = info.pointerId;
        this.#capturedDeferred = info.deferred;
        if (info.deferred) {
          safeSetPointerCapture(this.#canvas, info.pointerId);
          this.#onDeferredCapture?.(info);
        }
      } else {
        if (this.#capturedPointerId !== null) {
          safeReleasePointerCapture(this.#canvas, this.#capturedPointerId);
        }
        this.#capturedPointerId = null;
        this.#capturedDeferred = false;
      }
    });

    const doc = this.#canvas.ownerDocument;
    const win = doc.defaultView;

    // Document-level touch tracking ensures off-canvas fingers are counted per viewport.
    doc.addEventListener("pointerdown", this.#onDocPointerDown, true);
    doc.addEventListener("pointerup", this.#onDocPointerEnd);
    doc.addEventListener("pointercancel", this.#onDocPointerEnd);

    // Canvas capture listeners run before TrackballControls / TransformControls.
    this.#canvas.addEventListener("pointerdown", this.#onPointerDown, true);
    this.#canvas.addEventListener("pointermove", this.#onPointerMove, true);
    this.#canvas.addEventListener("pointerup", this.#onPointerUp, true);
    this.#canvas.addEventListener("pointercancel", this.#onPointerCancel, true);
    this.#canvas.addEventListener("pointerleave", this.#onPointerLeave);
    this.#canvas.addEventListener("wheel", this.#onWheel, { capture: true, passive: false });
    this.#canvas.addEventListener("contextmenu", this.#onContextMenu);

    // Fallback cleanup if pointerup/cancel fires outside canvas without pointer capture.
    win?.addEventListener("pointerup", this.#onWindowPointerEnd);
    win?.addEventListener("pointercancel", this.#onWindowPointerEnd);
  }

  get disposed(): boolean {
    return this.#disposed;
  }

  /** Exposes per-viewport multi-touch state for diagnostics and tests. */
  isExtraFinger(pointerType: string, pointerId: number): boolean {
    return pointerType === "touch" && this.#fingers.isExtra(pointerId);
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    // Whatever is pressed or dragged ends here: its release would not be heard any more.
    for (const press of this.#downMap.values()) {
      this.#router.dispatchPointer(this.#buildPointerSample("cancel", press.last, false));
    }
    this.#disposed = true;
    this.#offCapture?.();
    this.#offCapture = null;
    const doc = this.#canvas.ownerDocument;
    const win = doc.defaultView;
    doc.removeEventListener("pointerdown", this.#onDocPointerDown, true);
    doc.removeEventListener("pointerup", this.#onDocPointerEnd);
    doc.removeEventListener("pointercancel", this.#onDocPointerEnd);

    this.#canvas.removeEventListener("pointerdown", this.#onPointerDown, true);
    this.#canvas.removeEventListener("pointermove", this.#onPointerMove, true);
    this.#canvas.removeEventListener("pointerup", this.#onPointerUp, true);
    this.#canvas.removeEventListener("pointercancel", this.#onPointerCancel, true);
    this.#canvas.removeEventListener("pointerleave", this.#onPointerLeave);
    this.#canvas.removeEventListener("wheel", this.#onWheel, { capture: true });
    this.#canvas.removeEventListener("contextmenu", this.#onContextMenu);

    win?.removeEventListener("pointerup", this.#onWindowPointerEnd);
    win?.removeEventListener("pointercancel", this.#onWindowPointerEnd);

    this.#downMap.clear();
    this.#rightDown = null;
    this.#pendingTap = null;
    this.#fingers.reset();
  }

  #readViewportRect(): ViewportRect {
    const r = this.#canvas.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }

  #makeLazyRay(clientX: number, clientY: number): () => PointerRay | null {
    let computed = false;
    let cached: PointerRay | null = null;
    return () => {
      if (computed) {
        return cached;
      }
      computed = true;
      const camera = this.#getCamera();
      if (camera === null) {
        cached = null;
        return null;
      }
      const rect = this.#canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        cached = null;
        return null;
      }
      const ray = rayThroughPointer(this.#raycaster, this.#canvas, camera, clientX, clientY);
      cached = {
        origin: [ray.origin.x, ray.origin.y, ray.origin.z],
        direction: [ray.direction.x, ray.direction.y, ray.direction.z],
      };
      return cached;
    };
  }

  #buildPointerSample(phase: PointerPhase, e: PointerEvent, isExtra: boolean): PointerSample {
    return {
      phase,
      clientX: e.clientX,
      clientY: e.clientY,
      button: e.button,
      buttons: e.buttons,
      shiftKey: e.shiftKey,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
      pointerType: e.pointerType || "mouse",
      pointerId: e.pointerId,
      isExtraFinger: isExtra,
      viewportRect: this.#readViewportRect(),
      ray: this.#makeLazyRay(e.clientX, e.clientY),
    };
  }

  readonly #onDocPointerDown = (e: PointerEvent): void => {
    if (e.pointerType === "touch") {
      this.#fingers.down(e.pointerId, e.target === this.#canvas, e.isPrimary, e.clientX, e.clientY);
    }
  };

  readonly #onDocPointerEnd = (e: PointerEvent): void => {
    if (e.pointerType === "touch") {
      this.#fingers.up(e.pointerId, e.type === "pointercancel", e.clientX, e.clientY);
    }
  };

  readonly #onPointerDown = (e: PointerEvent): void => {
    if (this.#disposed) {
      return;
    }
    const pointerType = e.pointerType || "mouse";
    const isExtra = this.isExtraFinger(pointerType, e.pointerId);

    if (isExtra) {
      // A second finger hands control to pinch/camera navigation; none of the
      // active fingers may trigger a single-finger tap on release.
      for (const press of this.#downMap.values()) {
        press.moved = true;
      }
      this.#pendingTap = null;
      this.#router.cancelActiveCapture("multitouch");
      for (const press of this.#downMap.values()) {
        if (press.kept && press.pointerType === "touch") {
          this.#onFingerFreed?.(press.last);
          press.kept = false;
        }
      }
      this.#router.dispatchPointer(this.#buildPointerSample("down", e, true));
      return;
    }

    if (e.button === 2) {
      this.#rightDown = { x: e.clientX, y: e.clientY };
    } else {
      this.#rightDown = null;
    }
    this.#pendingTap = null;

    const press: TrackedPress = {
      x: e.clientX,
      y: e.clientY,
      button: e.button,
      pointerType,
      moved: false,
      last: e,
      kept: false,
    };
    this.#downMap.set(e.pointerId, press);

    const decision = this.#router.dispatchPointer(this.#buildPointerSample("down", e, false));
    if (decision === "capture") {
      safeSetPointerCapture(this.#canvas, e.pointerId);
    }
    if (decision !== "pass") {
      e.stopImmediatePropagation();
      press.kept = true;
    }
  };

  readonly #onPointerMove = (e: PointerEvent): void => {
    if (this.#disposed) {
      return;
    }
    const pointerType = e.pointerType || "mouse";
    const isExtra = this.isExtraFinger(pointerType, e.pointerId);
    const down = this.#downMap.get(e.pointerId);
    if (down !== undefined) {
      down.last = e;
      const limit = tapSlop(down.pointerType, this.#tapSlopPx);
      down.moved ||= Math.hypot(e.clientX - down.x, e.clientY - down.y) > limit;
    }

    const wasCaptured = this.#router.activeCapture?.pointerId === e.pointerId;
    const decision = this.#router.dispatchPointer(this.#buildPointerSample("move", e, isExtra));
    if (wasCaptured || decision !== "pass") {
      e.stopImmediatePropagation();
    }
  };

  readonly #onPointerUp = (e: PointerEvent): void => {
    this.#handlePointerEnd("up", e, false);
  };

  readonly #onPointerCancel = (e: PointerEvent): void => {
    this.#handlePointerEnd("cancel", e, false);
  };

  #handlePointerEnd(phase: "up" | "cancel", e: PointerEvent, fromWindow: boolean): void {
    if (this.#disposed) {
      return;
    }
    const pointerType = e.pointerType || "mouse";
    const isExtra = this.isExtraFinger(pointerType, e.pointerId);
    const activeCapture = this.#router.activeCapture;
    const wasCaptured = activeCapture !== null && activeCapture.pointerId === e.pointerId;
    const wasDeferredCapture = wasCaptured && (activeCapture.deferred || this.#capturedDeferred);
    const down = this.#downMap.get(e.pointerId) ?? null;
    this.#downMap.delete(e.pointerId);
    if (this.#pendingTap?.pointerId === e.pointerId) {
      this.#pendingTap = null;
    }

    const sample = this.#buildPointerSample(phase, e, isExtra);
    const decision = this.#router.dispatchPointer(sample);

    if (wasCaptured) {
      safeReleasePointerCapture(this.#canvas, e.pointerId);
      // For deferred captures (e.g. Sculpt after async raycast), allow `pointerup`
      // to reach ownerDocument so TrackballControls cleans up its internal pointer list.
      if (!wasDeferredCapture) {
        e.stopImmediatePropagation();
      }
      return;
    }

    if (decision !== "pass") {
      // Do not stop propagation of uncaptured pointerup/cancel: downstream bubble
      // listeners (TransformControls on canvas, TrackballControls on document) saw
      // pointerdown and must receive pointerup to clear their drag/rotate state.
      return;
    }

    if (
      phase === "up" &&
      down !== null &&
      down.button === 0 &&
      !down.moved &&
      !isExtra &&
      !this.#router.isTapSuppressed(e.pointerId)
    ) {
      const limit = tapSlop(down.pointerType, this.#tapSlopPx);
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) <= limit) {
        const tap: TapSample = {
          clientX: sample.clientX,
          clientY: sample.clientY,
          downX: down.x,
          downY: down.y,
          button: sample.button,
          buttons: sample.buttons,
          shiftKey: sample.shiftKey,
          ctrlKey: sample.ctrlKey,
          altKey: sample.altKey,
          metaKey: sample.metaKey,
          pointerType: sample.pointerType,
          pointerId: sample.pointerId,
          isExtraFinger: false,
          viewportRect: sample.viewportRect,
          ray: sample.ray,
        };
        // Dispatch taps at the window bubble phase (after canvas/document bubble
        // listeners like TransformControls and TrackballControls finish pointerup
        // and clear `dragging` / pointer lists), without swallowing `pointerup`.
        const canDeferToWindow =
          !fromWindow && e.bubbles && this.#canvas.isConnected && this.#canvas.ownerDocument.defaultView !== null;
        if (canDeferToWindow) {
          this.#pendingTap = { pointerId: e.pointerId, tap };
        } else if (!this.#router.dragging) {
          this.#router.dispatchTap(tap);
        }
      }
    }
  }

  readonly #onWindowPointerEnd = (e: PointerEvent): void => {
    if (this.#disposed) {
      return;
    }
    if (e.target === this.#canvas) {
      const pending = this.#pendingTap;
      if (pending !== null && pending.pointerId === e.pointerId) {
        this.#pendingTap = null;
        if (e.type === "pointerup" && !this.#router.dragging && !this.#router.isTapSuppressed(e.pointerId)) {
          this.#router.dispatchTap(pending.tap);
        }
      }
      return;
    }
    if (!this.#downMap.has(e.pointerId) && this.#router.activeCapture?.pointerId !== e.pointerId) {
      return;
    }
    this.#handlePointerEnd(e.type === "pointercancel" ? "cancel" : "up", e, true);
  };

  readonly #onPointerLeave = (e: PointerEvent): void => {
    if (this.#disposed) {
      return;
    }
    this.#router.dispatchPointer(this.#buildPointerSample("leave", e, false));
  };

  readonly #onWheel = (e: WheelEvent): void => {
    if (this.#disposed) {
      return;
    }
    const wheel: WheelSample = {
      clientX: e.clientX,
      clientY: e.clientY,
      deltaX: e.deltaX,
      deltaY: e.deltaY,
      ctrlKey: e.ctrlKey,
      shiftKey: e.shiftKey,
      altKey: e.altKey,
      metaKey: e.metaKey,
    };
    if (this.#router.dispatchWheel(wheel)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  };

  readonly #onContextMenu = (e: MouseEvent): void => {
    if (this.#disposed) {
      return;
    }
    const down = this.#rightDown;
    this.#rightDown = null;
    if (down !== null && Math.hypot(e.clientX - down.x, e.clientY - down.y) > RIGHT_CLICK_SLOP_PX) {
      // Right-drag panned the camera; suppress both the native menu and app menu.
      e.preventDefault();
      return;
    }
    const sample: ContextMenuSample = {
      clientX: e.clientX,
      clientY: e.clientY,
      shiftKey: e.shiftKey,
      viewportRect: this.#readViewportRect(),
      ray: this.#makeLazyRay(e.clientX, e.clientY),
    };
    if (this.#router.dispatchContextMenu(sample)) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
}
