// Align: registers one mesh onto another. The document says which two; most
// ways of doing it are commands, and the one that takes clicks is its sub-tool.
import { alignMeshes } from "../../../editor-core/commands/transform";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool, watch } from "../../../editor-core/showcase-tool";
import { LandmarkTool } from "./landmark-tool";

export class AlignTool extends ShowcaseTool {
  readonly id = "align";
  readonly landmarks = new LandmarkTool(this.editor);
  override readonly subTools = [this.landmarks];

  constructor(editor: Editor) {
    super(editor, {});
  }

  override initialSubTool(last: string | null): string | null {
    return this.#canPick ? last : null;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { document, store, toolbox } = this.editor;
    this.landmarks.keepFor(this.#meshes);
    watch(signal, [store, document], () => {
      this.landmarks.keepFor(this.#meshes);
      if (!this.#canPick && this.landmarks.isOn) {
        toolbox.back();
      }
    });
  }

  get #meshes() {
    const { document, selectedMesh } = this.editor;
    return alignMeshes(document.getSnapshot(), selectedMesh);
  }

  /** There are two meshes, and the one to move may be moved. */
  get #canPick(): boolean {
    const meshes = this.#meshes;
    return meshes !== null && this.editor.document.itemOf(meshes.moving)?.locked === false;
  }
}
