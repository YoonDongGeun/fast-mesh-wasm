// Concrete Three.js / R3F adapter implementing the headless `ViewportRenderer` port.
// Connects `MeshMaterialCache`, viewport drag state, and optional `CameraPort`
// into `editor.viewport.attach(adapter)` with deterministic cleanup on unmount.
import type { AppState } from "../../app/state/app-state";
import type { CameraPort, Editor, ViewportBridge, ViewportRenderer } from "../../editor-core";
import { getMeshMaterialCache, type MeshMaterialCache } from "./mesh-material-cache";
import { view } from "./view";

export interface ThreeViewportAdapterOptions {
  readonly app: AppState;
  readonly editor?: Editor | null;
  readonly camera?: CameraPort;
  /** Whether `dispose()` should dispose all cached materials (default: `false`). */
  readonly ownMaterials?: boolean;
}

export class ThreeViewportAdapter implements ViewportRenderer {
  readonly id = "three-r3f";
  readonly materials: MeshMaterialCache;
  readonly camera?: CameraPort;
  readonly #editor: Editor | null;
  readonly #ownMaterials: boolean;
  #disposed = false;

  constructor(options: ThreeViewportAdapterOptions) {
    this.materials = getMeshMaterialCache(options.app);
    this.camera = options.camera;
    this.#editor = options.editor ?? null;
    this.#ownMaterials = options.ownMaterials ?? false;
  }

  attach(_bridge: ViewportBridge): () => void {
    const editor = this.#editor;
    if (editor === null) {
      return () => {};
    }
    const onDrag = (dragging: boolean) => editor.pointer.setDragging(dragging);
    view.dragListeners.add(onDrag);
    editor.pointer.setDragging(view.dragging);
    return () => {
      view.dragListeners.delete(onDrag);
      editor.pointer.setDragging(false);
    };
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    if (this.#ownMaterials) {
      this.materials.disposeAll();
    }
  }
}
