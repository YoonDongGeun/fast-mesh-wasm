// Concrete Three.js / R3F adapter implementing the headless `EditorRenderer` port.
// Bridges `SceneMaterials`, viewport drag runtime, and optional `CameraViewport`
// into `EditorCore.scene.attach(adapter)` with deterministic cleanup on unmount.
import type { AppState } from "../../app/state/app-state";
import type { CameraViewport, EditorCore, EditorRenderer, EditorScene } from "../../editor-core";
import { getSceneMaterials, type SceneMaterials } from "./scene-materials";
import { view } from "./view";

export interface ThreeRendererAdapterOptions {
  readonly app: AppState;
  readonly editor?: EditorCore | null;
  readonly camera?: CameraViewport;
  /** Whether `dispose()` should dispose all materials (default: `false` when shared across remounts). */
  readonly ownMaterials?: boolean;
}

export class ThreeRendererAdapter implements EditorRenderer {
  readonly id = "three-r3f";
  readonly materials: SceneMaterials;
  readonly camera?: CameraViewport;
  readonly #editor: EditorCore | null;
  readonly #ownMaterials: boolean;
  #disposed = false;

  constructor(options: ThreeRendererAdapterOptions) {
    this.materials = getSceneMaterials(options.app);
    this.camera = options.camera;
    this.#editor = options.editor ?? null;
    this.#ownMaterials = options.ownMaterials ?? false;
  }

  attach(_scene: EditorScene): () => void {
    const editor = this.#editor;
    if (editor === null) {
      return () => {};
    }
    const onDrag = (dragging: boolean) => editor.input.setDragging(dragging);
    view.dragListeners.add(onDrag);
    editor.input.setDragging(view.dragging);
    return () => {
      view.dragListeners.delete(onDrag);
      editor.input.setDragging(false);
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
