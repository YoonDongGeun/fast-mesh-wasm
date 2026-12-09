// Concrete Three.js / R3F adapter implementing the headless `ViewportRenderer` port.
// Each adapter owns an isolated `ViewportRuntime` (for multi-viewport isolation),
// connects `MeshMaterialCache`, and bridges drag state into `editor.pointer`.
import type { AppState, CameraPreset, CameraStep } from "../../app/state/app-state";
import type { CameraPort, Editor, EditorScene, ViewportRenderer } from "../../editor-core";
import { getMeshMaterialCache, type MeshMaterialCache } from "./mesh-material-cache";
import { defaultViewportRuntime, ViewportRuntime } from "./viewport-runtime";

export interface ThreeViewportAdapterOptions {
  readonly app: AppState;
  readonly editor?: Editor | null;
  readonly camera?: CameraPort<CameraPreset, CameraStep>;
  /** Optional shared `ViewportRuntime` (defaults to a fresh isolated instance per adapter). */
  readonly runtime?: ViewportRuntime;
  /** Whether `dispose()` should dispose all cached materials (default: `false`). */
  readonly ownMaterials?: boolean;
}

export class ThreeViewportAdapter implements ViewportRenderer<CameraPreset, CameraStep> {
  readonly id = "three-r3f";
  readonly materials: MeshMaterialCache;
  readonly runtime: ViewportRuntime;
  readonly camera?: CameraPort<CameraPreset, CameraStep>;
  readonly #editor: Editor | null;
  readonly #ownMaterials: boolean;
  readonly #ownRuntime: boolean;
  #disposed = false;

  constructor(options: ThreeViewportAdapterOptions) {
    this.materials = getMeshMaterialCache(options.app);
    this.runtime = options.runtime ?? new ViewportRuntime();
    this.#ownRuntime = options.runtime === undefined;
    this.camera = options.camera;
    this.#editor = options.editor ?? null;
    this.#ownMaterials = options.ownMaterials ?? false;
  }

  attach(_scene: EditorScene<CameraPreset, CameraStep>): () => void {
    const editor = this.#editor;
    if (editor === null) {
      return () => {};
    }
    const onDrag = (dragging: boolean) => editor.pointer.setDragging(dragging);
    this.runtime.dragListeners.add(onDrag);
    editor.pointer.setDragging(this.runtime.dragging);
    return () => {
      this.runtime.dragListeners.delete(onDrag);
      editor.pointer.setDragging(false);
    };
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    if (this.#ownRuntime) {
      this.runtime.dispose();
    }
    if (this.#ownMaterials) {
      this.materials.disposeAll();
    }
  }
}

/**
 * Returns the `ViewportRuntime` attached to `editor.scene.renderer` when it is
 * a `ThreeViewportAdapter`, or falls back to `defaultViewportRuntime`.
 */
export function getEditorViewportRuntime(editor: Editor | null | undefined): ViewportRuntime {
  const renderer = editor?.scene.renderer;
  if (renderer instanceof ThreeViewportAdapter) {
    return renderer.runtime;
  }
  return defaultViewportRuntime;
}
