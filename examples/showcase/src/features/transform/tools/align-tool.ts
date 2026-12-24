// Align: registers one mesh onto another. The document says which two; most
// ways of doing it are commands, and the one that takes clicks is its sub-tool.
import { alignMeshes } from "../../../editor-core/commands/transform";
import type { Editor } from "../../../editor-core/editor";
import { follow, ShowcaseTool } from "../../../editor-core/showcase-tool";
import { LandmarkTool } from "./landmark-tool";

export class AlignTool extends ShowcaseTool {
  readonly id = "align";
  readonly landmarks = new LandmarkTool(this.editor);
  override readonly subTools = [this.landmarks];

  constructor(editor: Editor) {
    super(editor, {});
  }

  override initialSubTool(last: string | null): string | null {
    return this.#meshes === null ? null : last;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    const { document, store, toolbox } = this.editor;
    this.landmarks.keepFor(this.#meshes);
    follow(signal, [store, document], () => {
      this.landmarks.keepFor(this.#meshes);
      if (this.#meshes === null && this.landmarks.isOn) {
        toolbox.back();
      }
    });
  }

  get #meshes() {
    const { document, selectedMesh } = this.editor;
    return alignMeshes(document.getSnapshot(), selectedMesh);
  }
}
