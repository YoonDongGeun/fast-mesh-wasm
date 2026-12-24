// Image to relief (#267): the files the dialog was handed (dropped on the page,
// say), and the preview of its relief in the viewport.
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import type { Vec3 } from "../../../io/mesh-data";
import type { ReliefFiles } from "../ux/relief-files";

/** What the viewport previews: a coarse relief at the dialog's centre and rotation. */
export interface ReliefPreview {
  readonly mesh: { readonly positions: Float32Array; readonly indices: Uint32Array };
  readonly centre: Vec3;
  /** Euler XYZ degrees. */
  readonly rotationDeg: Vec3;
}

export interface ReliefState {
  /** The files last handed to the dialog, if any since it opened. */
  readonly files: ReliefFiles | null;
  readonly preview: ReliefPreview | null;
}

export class ReliefTool extends ShowcaseTool<ReliefState> {
  readonly id = "relief";

  constructor(editor: Editor) {
    super(editor, { files: null, preview: null });
  }

  override onClose(): void {
    this.patch({ files: null, preview: null });
  }

  /** Hands files to the dialog. */
  take(files: ReliefFiles): void {
    this.patch({ files });
  }

  setPreview(preview: ReliefPreview | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
