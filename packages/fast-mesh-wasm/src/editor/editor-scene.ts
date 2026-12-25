// Framework-agnostic bridge between a headless Editor and any 3D viewport renderer.
// Exposes three clear responsibilities without importing React, DOM, Three.js, or WASM:
// - `camera`: CameraBridge forwarding camera commands to the attached `CameraPort`
// - `cleanup`: CleanupRegistry tracking mesh-bound and tool-bound teardown callbacks
// - `attach(renderer)`: connects/disconnects a concrete `ViewportRenderer` adapter
import type { Vec3 } from "../api.js";
import type { MeshHandle } from "../handles.js";
import { CleanupRegistry } from "./cleanup-registry.js";
import { NavigationLock, type ReleaseLock } from "./navigation-lock.js";

/** World-space bounding sphere used to frame a non-mesh region. */
export interface CameraFocusBox {
  readonly center: Readonly<Vec3>;
  readonly radius: number;
}

/** Where a camera is and how it sees, in world coordinates. The directions are unit vectors. */
export interface CameraPose {
  readonly position: Readonly<Vec3>;
  /** Where it looks. */
  readonly direction: Readonly<Vec3>;
  readonly right: Readonly<Vec3>;
  readonly up: Readonly<Vec3>;
  /** The vertical field of view, in degrees; `null` for a parallel projection. */
  readonly fov: number | null;
  /** World to normalized device coordinates: a 4 × 4 matrix, column by column. */
  readonly viewProjection: readonly number[];
}

/** Camera control contract implemented by the active 3D viewport. */
export interface CameraPort<TPreset = string, TStep = unknown> {
  focusOn(mesh: MeshHandle, dir?: Readonly<Vec3>): void;
  focusBox?(box: CameraFocusBox, dir?: Readonly<Vec3>): void;
  resetView(): void;
  requestPreset?(preset: TPreset): void;
  requestDirection?(dir: Readonly<Vec3>, up: Readonly<Vec3>): void;
  requestStep?(step: TStep): void;
  /** Where the camera is now; `null` while there is none. */
  pose?(): CameraPose | null;
  /** Optional hook synchronized with `CameraBridge.navigationLock`. */
  setNavigationEnabled?(enabled: boolean): void;
}

interface AttachedCameraPort<TPreset, TStep> {
  readonly port: CameraPort<TPreset, TStep>;
  readonly cleanupSignal?: () => void;
}

/** Headless camera controller that safely no-ops when no 3D viewport is attached. */
export class CameraBridge<TPreset = string, TStep = unknown> {
  readonly navigationLock = new NavigationLock();
  readonly #ports: AttachedCameraPort<TPreset, TStep>[] = [];

  constructor() {
    this.navigationLock.onChange((locked) => {
      this.active?.setNavigationEnabled?.(!locked);
    });
  }

  get navigationLocked(): boolean {
    return this.navigationLock.locked;
  }

  lockNavigation(reason: string, signal?: AbortSignal): ReleaseLock {
    return this.navigationLock.acquire(reason, signal);
  }

  get attached(): boolean {
    return this.#ports.length > 0;
  }

  get active(): CameraPort<TPreset, TStep> | null {
    return this.#ports.length > 0 ? this.#ports[this.#ports.length - 1].port : null;
  }

  attach(port: CameraPort<TPreset, TStep>, signal?: AbortSignal): () => void {
    if (signal?.aborted) {
      return () => {};
    }
    const detach = () => {
      const idx = this.#ports.lastIndexOf(entry);
      if (idx !== -1) {
        this.#ports.splice(idx, 1);
      }
      entry.cleanupSignal?.();
      this.active?.setNavigationEnabled?.(!this.navigationLock.locked);
    };
    const entry: AttachedCameraPort<TPreset, TStep> = {
      port,
      cleanupSignal: signal ? () => signal.removeEventListener("abort", detach) : undefined,
    };
    this.#ports.push(entry);
    port.setNavigationEnabled?.(!this.navigationLock.locked);
    signal?.addEventListener("abort", detach, { once: true });
    return detach;
  }

  focusOn(mesh: MeshHandle, dir?: Readonly<Vec3>): void {
    this.active?.focusOn(mesh, dir);
  }

  focusBox(box: CameraFocusBox, dir?: Readonly<Vec3>): void {
    this.active?.focusBox?.(box, dir);
  }

  resetView(): void {
    this.active?.resetView();
  }

  requestPreset(preset: TPreset): void {
    this.active?.requestPreset?.(preset);
  }

  requestDirection(dir: Readonly<Vec3>, up: Readonly<Vec3>): void {
    this.active?.requestDirection?.(dir, up);
  }

  requestStep(step: TStep): void {
    this.active?.requestStep?.(step);
  }

  /** Where the camera is now, for tools that measure on the screen; `null` without a viewport. */
  pose(): CameraPose | null {
    return this.active?.pose?.() ?? null;
  }

  dispose(): void {
    this.navigationLock.dispose();
    for (const entry of this.#ports) {
      entry.cleanupSignal?.();
    }
    this.#ports.length = 0;
  }
}

/** Contract for a concrete 3D renderer adapter (e.g. a Three.js / R3F viewport adapter). */
export interface ViewportRenderer<TPreset = string, TStep = unknown> {
  readonly id: string;
  readonly camera?: CameraPort<TPreset, TStep>;
  /** Called when attached to `EditorScene`; may return a detach cleanup callback. */
  attach?(scene: EditorScene<TPreset, TStep>): (() => void) | void;
  /**
   * Releases renderer-owned GPU resources on detach or editor dispose. The same
   * renderer may be attached again after it: React's strict mode does that.
   */
  dispose(): void;
}

/** Connects a headless Editor to a 3D viewport renderer, camera port, and cleanup registry. */
export class EditorScene<TPreset = string, TStep = unknown> {
  readonly camera = new CameraBridge<TPreset, TStep>();
  readonly cleanup = new CleanupRegistry();
  #renderer: ViewportRenderer<TPreset, TStep> | null = null;
  #detachRenderer: (() => void) | null = null;
  #detachCamera: (() => void) | null = null;
  #detachSignal: (() => void) | null = null;
  #disposed = false;

  get renderer(): ViewportRenderer<TPreset, TStep> | null {
    return this.#renderer;
  }

  get attached(): boolean {
    return this.#renderer !== null;
  }

  attach(renderer: ViewportRenderer<TPreset, TStep>, signal?: AbortSignal): () => void {
    if (this.#disposed || signal?.aborted) {
      return () => {};
    }
    this.detach();
    this.#renderer = renderer;
    if (renderer.camera !== undefined) {
      this.#detachCamera = this.camera.attach(renderer.camera);
    }
    const cleanup = renderer.attach?.(this);
    this.#detachRenderer = typeof cleanup === "function" ? cleanup : null;

    const detachThis = () => {
      if (this.#renderer === renderer) {
        this.detach();
      }
    };
    if (signal !== undefined) {
      signal.addEventListener("abort", detachThis, { once: true });
      this.#detachSignal = () => signal.removeEventListener("abort", detachThis);
    }
    return detachThis;
  }

  detach(): void {
    const detachSig = this.#detachSignal;
    const detachCam = this.#detachCamera;
    const detachRen = this.#detachRenderer;
    const renderer = this.#renderer;
    this.#detachSignal = null;
    this.#detachCamera = null;
    this.#detachRenderer = null;
    this.#renderer = null;
    detachSig?.();
    detachCam?.();
    detachRen?.();
    renderer?.dispose();
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    this.detach();
    this.cleanup.dispose();
    this.camera.dispose();
  }
}
