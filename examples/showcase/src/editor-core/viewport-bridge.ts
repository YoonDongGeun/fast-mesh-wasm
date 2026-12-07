// Framework-agnostic bridge between the headless Editor and any 3D viewport renderer.
// Exposes three clear responsibilities without importing Three.js or DOM:
// - `camera`: CameraBridge forwarding camera commands to the attached `CameraPort`
// - `cleanup`: CleanupRegistry tracking mesh-bound and tool-bound teardown callbacks
// - `attach(renderer)`: connects/disconnects a concrete `ViewportRenderer` adapter
import type { MeshHandle } from "fast-mesh-wasm";
import type { CameraPreset, CameraStep } from "../app/state/types";
import type { Vec3 } from "../io/mesh-data";
import { CleanupRegistry } from "./cleanup-registry";

/** Camera control contract implemented by the active 3D viewport. */
export interface CameraPort {
  focusOn(mesh: MeshHandle, dir?: readonly [number, number, number]): void;
  focusBox?(box: { center: readonly [number, number, number]; radius: number }, dir?: readonly [number, number, number]): void;
  resetView(): void;
  requestPreset?(preset: CameraPreset): void;
  requestDirection?(dir: Vec3, up: Vec3): void;
  requestStep?(step: CameraStep): void;
}

/** Headless camera controller that safely no-ops when no 3D viewport is attached. */
export class CameraBridge {
  readonly #ports: CameraPort[] = [];

  get attached(): boolean {
    return this.#ports.length > 0;
  }

  get active(): CameraPort | null {
    return this.#ports.length > 0 ? this.#ports[this.#ports.length - 1] : null;
  }

  attach(port: CameraPort, signal?: AbortSignal): () => void {
    if (signal?.aborted) {
      return () => {};
    }
    this.#ports.push(port);
    const detach = () => {
      const idx = this.#ports.lastIndexOf(port);
      if (idx !== -1) {
        this.#ports.splice(idx, 1);
      }
      signal?.removeEventListener("abort", detach);
    };
    signal?.addEventListener("abort", detach, { once: true });
    return detach;
  }

  focusOn(mesh: MeshHandle, dir?: readonly [number, number, number]): void {
    this.active?.focusOn(mesh, dir);
  }

  focusBox(box: { center: readonly [number, number, number]; radius: number }, dir?: readonly [number, number, number]): void {
    this.active?.focusBox?.(box, dir);
  }

  resetView(): void {
    this.active?.resetView();
  }

  requestPreset(preset: CameraPreset): void {
    this.active?.requestPreset?.(preset);
  }

  requestDirection(dir: Vec3, up: Vec3): void {
    this.active?.requestDirection?.(dir, up);
  }

  requestStep(step: CameraStep): void {
    this.active?.requestStep?.(step);
  }

  dispose(): void {
    this.#ports.length = 0;
  }
}

/** Contract for a concrete 3D renderer adapter (e.g. `ThreeViewportAdapter`). */
export interface ViewportRenderer {
  readonly id: string;
  readonly camera?: CameraPort;
  /** Called when attached to `ViewportBridge`; may return a detach cleanup callback. */
  attach?(bridge: ViewportBridge): (() => void) | void;
  /** Releases renderer-owned GPU resources on detach or editor dispose. */
  dispose(): void;
}

/** Connects the headless Editor to a 3D viewport renderer, camera port, and cleanup registry. */
export class ViewportBridge {
  readonly camera = new CameraBridge();
  readonly cleanup = new CleanupRegistry();
  #renderer: ViewportRenderer | null = null;
  #detachRenderer: (() => void) | null = null;
  #detachCamera: (() => void) | null = null;
  #disposed = false;

  get renderer(): ViewportRenderer | null {
    return this.#renderer;
  }

  get attached(): boolean {
    return this.#renderer !== null;
  }

  attach(renderer: ViewportRenderer, signal?: AbortSignal): () => void {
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
      signal?.removeEventListener("abort", detachThis);
    };
    signal?.addEventListener("abort", detachThis, { once: true });
    return detachThis;
  }

  detach(): void {
    const detachCam = this.#detachCamera;
    const detachRen = this.#detachRenderer;
    const renderer = this.#renderer;
    this.#detachCamera = null;
    this.#detachRenderer = null;
    this.#renderer = null;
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
