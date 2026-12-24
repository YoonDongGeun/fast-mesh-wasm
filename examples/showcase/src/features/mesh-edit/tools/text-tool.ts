// Text (#260): the preview of the dialog's text in the viewport. The text itself
// is the Surface Stamp's: the dialog and the stamp write the same letters.
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import type { Vec3 } from "../../../io/mesh-data";

/** What the viewport previews: the text mesh at the dialog's centre and rotation. */
export interface TextPreview {
  readonly mesh: { readonly positions: Float32Array; readonly indices: Uint32Array };
  readonly centre: Vec3;
  /** Euler XYZ degrees. */
  readonly rotationDeg: Vec3;
}

export class TextTool extends ShowcaseTool<{ readonly preview: TextPreview | null }> {
  readonly id = "text";

  constructor(editor: Editor) {
    super(editor, { preview: null });
  }

  override onClose(): void {
    this.setPreview(null);
  }

  setPreview(preview: TextPreview | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
