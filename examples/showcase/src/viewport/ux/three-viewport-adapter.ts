// Concrete Three.js / R3F adapter implementing the headless `ViewportRenderer` port.
// Each adapter owns an isolated `ViewportRuntime` (for multi-viewport isolation),
// connects `MeshMaterialCache`, mounts the single `CanvasInputAdapter` on the
// viewport canvas, and synchronizes `CameraBridge.navigationLock` with `orbit.enabled`.
import * as THREE from "three";
import type { TrackballControls } from "three/addons/controls/TrackballControls.js";
import type { CameraPreset, CameraStep } from "../../editor-core/state/types";
import {
  type CameraPort,
  type CameraPose,
  createViewCameraPort,
  type Editor,
  type EditorDocument,
  type EditorScene,
  type ViewportRenderer,
} from "../../editor-core";
import { CanvasInputAdapter } from "./canvas-input-adapter";
import { getMeshMaterialCache, type MeshMaterialCache } from "./mesh-material-cache";
import { giveToCamera } from "./touch";
import { defaultViewportRuntime, ViewportRuntime } from "./viewport-runtime";

export interface ThreeViewportAdapterOptions {
  readonly editor: Editor;
  readonly document?: Pick<EditorDocument, "subscribe" | "getSnapshot">;
  readonly camera?: CameraPort<CameraPreset, CameraStep>;
  /** Optional shared `ViewportRuntime` (defaults to a fresh isolated instance per adapter). */
  readonly runtime?: ViewportRuntime;
  /** Whether `dispose()` should dispose all cached materials (default: `false`). */
  readonly ownMaterials?: boolean;
}

export interface ViewportCanvasBinding {
  readonly canvas: HTMLCanvasElement;
  readonly getCamera: () => THREE.Camera | null;
  readonly orbit?: TrackballControls | null;
}

/** Where a camera is and how it sees, in f64. */
export function poseOf(camera: THREE.Camera): CameraPose {
  camera.updateMatrixWorld();
  const [right, up, back, position] = [0, 1, 2, 3].map(() => new THREE.Vector3());
  camera.matrixWorld.extractBasis(right, up, back);
  position.setFromMatrixPosition(camera.matrixWorld);
  const world = camera.matrixWorld.clone().invert();
  return {
    position: position.toArray(),
    direction: back.normalize().negate().toArray(),
    right: right.normalize().toArray(),
    up: up.normalize().toArray(),
    fov: camera instanceof THREE.PerspectiveCamera ? camera.fov : null,
    viewProjection: world.premultiply(camera.projectionMatrix).toArray(),
  };
}

export class ThreeViewportAdapter implements ViewportRenderer<CameraPreset, CameraStep> {
  readonly id = "three-r3f";
  readonly materials: MeshMaterialCache;
  readonly runtime: ViewportRuntime;
  readonly camera: CameraPort<CameraPreset, CameraStep>;
  readonly #editor: Editor;
  readonly #ownMaterials: boolean;
  readonly #ownRuntime: boolean;
  #attachedScene: EditorScene<CameraPreset, CameraStep> | null = null;
  #viewport: ViewportCanvasBinding | null = null;
  #inputAdapter: CanvasInputAdapter | null = null;
  #navigationEnabled = true;
  #disposed = false;

  constructor(options: ThreeViewportAdapterOptions) {
    this.materials = getMeshMaterialCache(options.document ?? options.editor.document);
    this.runtime = options.runtime ?? new ViewportRuntime();
    this.#ownRuntime = options.runtime === undefined;
    this.#editor = options.editor;
    this.#ownMaterials = options.ownMaterials ?? false;
    const baseCamera = options.camera ?? createViewCameraPort(options.editor.view);
    this.camera = {
      focusOn: (mesh, dir) => baseCamera.focusOn(mesh, dir),
      resetView: () => baseCamera.resetView(),
      ...(baseCamera.focusBox ? { focusBox: (box, dir) => baseCamera.focusBox!(box, dir) } : {}),
      ...(baseCamera.requestPreset ? { requestPreset: (preset) => baseCamera.requestPreset!(preset) } : {}),
      ...(baseCamera.requestDirection
        ? { requestDirection: (dir, up) => baseCamera.requestDirection!(dir, up) }
        : {}),
      ...(baseCamera.requestStep ? { requestStep: (step) => baseCamera.requestStep!(step) } : {}),
      pose: () => {
        const camera = this.#viewport?.getCamera() ?? null;
        return camera === null ? null : poseOf(camera);
      },
      setNavigationEnabled: (enabled) => {
        this.#navigationEnabled = enabled;
        baseCamera.setNavigationEnabled?.(enabled);
        this.#syncOrbitEnabled();
      },
    };
  }

  /** Active `CanvasInputAdapter`, mounted while both the scene and canvas are attached. */
  get inputAdapter(): CanvasInputAdapter | null {
    return this.#inputAdapter;
  }

  /**
   * Binds the live canvas, camera getter, and TrackballControls to this adapter.
   * Safe to call before or after `editor.scene.attach(adapter)`.
   */
  bindViewport(binding: ViewportCanvasBinding): () => void {
    if (this.#disposed) {
      return () => {};
    }
    const prevOrbit = this.#viewport?.orbit ?? this.runtime.orbit;
    const nextOrbit = binding.orbit ?? this.runtime.orbit;
    if (prevOrbit !== null && prevOrbit !== undefined && prevOrbit !== nextOrbit) {
      prevOrbit.enabled = true;
    }
    this.#viewport = binding;
    this.#syncInputAdapter();
    this.#syncOrbitEnabled();
    return () => {
      if (this.#viewport === binding) {
        const orbit = binding.orbit ?? this.runtime.orbit;
        if (orbit !== null && orbit !== undefined) {
          orbit.enabled = true;
        }
        this.#viewport = null;
        this.#teardownInputAdapter();
      }
    };
  }

  attach(scene: EditorScene<CameraPreset, CameraStep>): () => void {
    this.#attachedScene = scene;
    const editor = this.#editor;
    const onDrag = (dragging: boolean) => editor.pointer.setDragging(dragging);
    this.runtime.dragListeners.add(onDrag);
    editor.pointer.setDragging(this.runtime.dragging);
    this.#syncInputAdapter();
    this.#syncOrbitEnabled();
    return () => {
      this.runtime.dragListeners.delete(onDrag);
      editor.pointer.setDragging(false);
      this.#teardownInputAdapter();
      if (this.#attachedScene === scene) {
        this.#attachedScene = null;
        this.#navigationEnabled = true;
      }
      this.#syncOrbitEnabled();
    };
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    const orbit = this.#viewport?.orbit ?? this.runtime.orbit;
    if (orbit !== null && orbit !== undefined) {
      orbit.enabled = true;
    }
    this.#teardownInputAdapter();
    this.#viewport = null;
    this.#attachedScene = null;
    if (this.#ownRuntime) {
      this.runtime.dispose();
    }
    if (this.#ownMaterials) {
      this.materials.disposeAll();
    }
  }

  #syncInputAdapter(): void {
    this.#teardownInputAdapter();
    if (this.#disposed || this.#attachedScene === null || this.#viewport === null) {
      return;
    }
    const { canvas, getCamera } = this.#viewport;
    this.#inputAdapter = new CanvasInputAdapter({
      canvas,
      getCamera,
      router: this.#editor.pointer,
      onDeferredCapture: () => {
        this.#syncOrbitEnabled();
      },
      onFingerFreed: (finger) => {
        const orbit = this.#viewport?.orbit ?? this.runtime.orbit;
        if (orbit !== null && orbit !== undefined) {
          giveToCamera(orbit, finger);
        }
      },
    });
  }

  #teardownInputAdapter(): void {
    if (this.#inputAdapter !== null) {
      this.#inputAdapter.dispose();
      this.#inputAdapter = null;
    }
  }

  #syncOrbitEnabled(): void {
    const orbit = this.#viewport?.orbit ?? this.runtime.orbit;
    if (orbit === null || orbit === undefined) {
      return;
    }
    orbit.enabled = this.#attachedScene === null ? true : this.#navigationEnabled;
  }
}

/**
 * Returns the `ThreeViewportAdapter` attached to `editor.scene.renderer`, if any.
 */
export function getEditorViewportAdapter(editor: Editor | null | undefined): ThreeViewportAdapter | null {
  const renderer = editor?.scene.renderer;
  return renderer instanceof ThreeViewportAdapter ? renderer : null;
}

/**
 * Returns the `ViewportRuntime` attached to `editor.scene.renderer` when it is
 * a `ThreeViewportAdapter`, or falls back to `defaultViewportRuntime`.
 */
export function getEditorViewportRuntime(editor: Editor | null | undefined): ViewportRuntime {
  const adapter = getEditorViewportAdapter(editor);
  return adapter !== null ? adapter.runtime : defaultViewportRuntime;
}
