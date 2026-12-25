// Text (#260): the preview of the dialog's text in the viewport. The text itself
// is the Surface Stamp's: the dialog and the stamp write the same letters.
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import type { ShapePreview } from "../../../shared/domain/shape-preview";

export class TextTool extends ShowcaseTool<{ readonly preview: ShapePreview | null }> {
  readonly id = "text";

  constructor(editor: Editor) {
    super(editor, { preview: null });
  }

  override onClose(): void {
    this.setPreview(null);
  }

  setPreview(preview: ShapePreview | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
