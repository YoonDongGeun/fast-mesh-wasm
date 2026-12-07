// Framework-agnostic scene, camera, and renderer port contracts for EditorCore.
// Keeps the editor core 100% free of Three.js / R3F / DOM imports while letting
// concrete adapters (e.g. ThreeRendererAdapter) attach and detach deterministically.
import type { MeshHandle } from "fast-mesh-wasm";
import type { CameraPreset, CameraStep } from "../app/state/types";
import type { Vec3 } from "../io/mesh-data";
import { SceneResources } from "./scene-resources";

/** Viewport camera port implemented by a concrete 3D renderer adapter. */
export interface CameraViewport {
  focusOn(mesh: MeshHandle, dir?: readonly [number, number, number]): void;
  focusBox?(box: { center: readonly [number, number, number]; radius: number }, dir?: readonly [number, number, number]): void;
  resetView(): void;
  requestPreset?(preset: CameraPreset): void;
  requestDirection?(dir: Vec3, up: Vec3): void;
  requestStep?(step: CameraStep): void;
}

/**
 * Renderer-agnostic camera facade owned by `EditorScene`.
 * Calls silently no-op when no viewport is attached (headless / SSR / tests).
 */
export class EditorCamera {
  readonly #attachments: CameraViewport[] = [];

  get attached(): boolean {
    return this.#attachments.length > 0;
  }

  get active(): CameraViewport | null {
    return this.#attachments.length > 0 ? this.#attachments[this.#attachments.length - 1] : null;
  }

  attach(viewport: CameraViewport, signal?: AbortSignal): () => void {
    if (signal?.aborted) {
      return () => {};
    }
    this.#attachments.push(viewport);
    const detach = () => {
      const idx = this.#attachments.lastIndexOf(viewport);
      if (idx !== -1) {
        this.#attachments.splice(idx, 1);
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
    this.#attachments.length = 0;
  }
}

/** Concrete 3D renderer adapter contract (implemented by `ThreeRendererAdapter`). */
export interface EditorRenderer {
  readonly id: string;
  readonly camera?: CameraViewport;
  /** Optional hook called when attached to an `EditorScene`; may return a cleanup callback. */
  attach?(scene: EditorScene): (() => void) | void;
  /** Releases renderer-owned GPU resources (materials, bindings, listeners). */
  dispose(): void;
}

/**
 * Headless scene coordinator owned by `EditorCore`.
 * Manages renderer attachment, camera port delegation, and deterministic `SceneResources`.
 */
export class EditorScene {
  readonly camera = new EditorCamera();
  readonly resources = new SceneResources();
  #renderer: EditorRenderer | null = null;
  #detachRenderer: (() => void) | null = null;
  #detachCamera: (() => void) | null = null;
  #disposed = false;

  get renderer(): EditorRenderer | null {
    return this.#renderer;
  }

  get attached(): boolean {
    return this.#renderer !== null;
  }

  /**
   * Attaches a renderer adapter to this scene, replacing any previous attachment.
   * Returns an idempotent detach function.
   */
  attach(renderer: EditorRenderer, signal?: AbortSignal): () => void {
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
    this.resources.dispose();
    this.camera.dispose();
  }
}
