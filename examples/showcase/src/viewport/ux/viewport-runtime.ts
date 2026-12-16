// Per-viewport 60Hz mutable runtime state (camera, canvas, bindings, gizmo,
// orbit, drag/stroke flags, hover). Instantiated per `ThreeViewportAdapter` so
// multiple viewports can coexist in the same page with zero shared global state.
import type { MeshHandle } from "fast-mesh-wasm";
import type { MeshBinding } from "fast-mesh-wasm/three";
import { createContext, createElement, type ReactNode, useContext } from "react";
import type * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import type { TransformControls } from "three/addons/controls/TransformControls.js";

/** The mesh under the pointer: the vertex slot nearest to the hit, and CSS page coordinates. */
export interface Hover {
  mesh: MeshHandle;
  slot: number;
  x: number;
  y: number;
}

export class ViewportRuntime {
  camera: THREE.Camera | null = null;
  canvas: HTMLCanvasElement | null = null;
  bindings: ReadonlyMap<MeshHandle, MeshBinding> = new Map();
  gizmo: TransformControls | null = null;
  orbit: TrackballControls | null = null;
  dragging = false;
  stroking = false;
  strokeLanding: Promise<void> | null = null;
  readonly dragListeners = new Set<(dragging: boolean) => void>();
  hover: Hover | null = null;
  readonly hoverListeners = new Set<() => void>();
  sectionHandle: THREE.Object3D | null = null;
  pointerType = "mouse";
  multiTouch = false;
  pressTaken = false;
  private readonly extensions = new Map<symbol, unknown>();

  /** Attaches or detaches a typed feature extension slot isolated to this viewport runtime. */
  setExtension<T>(key: symbol, value: T | null): void {
    if (value === null) {
      this.extensions.delete(key);
    } else {
      this.extensions.set(key, value);
    }
  }

  /** Reads a typed feature extension slot from this viewport runtime, or `null` if unset. */
  getExtension<T>(key: symbol): T | null {
    return (this.extensions.get(key) as T | undefined) ?? null;
  }

  setDragging(dragging: boolean): void {
    if (this.dragging !== dragging) {
      this.dragging = dragging;
      for (const l of this.dragListeners) {
        l(dragging);
      }
    }
  }

  setHover(hover: Hover | null): void {
    const h = this.hover;
    const same =
      h === hover ||
      (h !== null && hover !== null && h.mesh === hover.mesh && h.slot === hover.slot && h.x === hover.x && h.y === hover.y);
    if (same) {
      return;
    }
    this.hover = hover;
    for (const l of this.hoverListeners) {
      l();
    }
  }

  afterStroke(run: () => void): void {
    if (this.stroking) {
      return;
    }
    if (this.strokeLanding !== null) {
      void this.strokeLanding.then(() => this.afterStroke(run));
      return;
    }
    run();
  }

  dispose(): void {
    this.camera = null;
    this.canvas = null;
    this.bindings = new Map();
    this.gizmo = null;
    this.orbit = null;
    this.dragging = false;
    this.stroking = false;
    this.strokeLanding = null;
    this.dragListeners.clear();
    this.hover = null;
    this.hoverListeners.clear();
    this.extensions.clear();
    this.sectionHandle = null;
    this.multiTouch = false;
    this.pressTaken = false;
  }
}

/** Default singleton runtime kept for backward compatibility with legacy layers and tests. */
export const defaultViewportRuntime = new ViewportRuntime();

const ViewportRuntimeContext = createContext<ViewportRuntime>(defaultViewportRuntime);

export function ViewportRuntimeProvider(props: { runtime: ViewportRuntime; children: ReactNode }) {
  return createElement(ViewportRuntimeContext.Provider, { value: props.runtime }, props.children);
}

/** Returns the nearest enclosing `ViewportRuntime` (or the default runtime when standalone). */
export function useViewportRuntime(): ViewportRuntime {
  return useContext(ViewportRuntimeContext);
}
