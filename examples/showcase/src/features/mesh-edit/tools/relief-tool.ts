// Image to relief (#267): the files the dialog was handed (dropped on the page,
// say), and the preview of its relief in the viewport.
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import type { ShapePreview } from "../../../shared/domain/shape-preview";
import type { ReliefFiles } from "../ux/relief-files";

export interface ReliefState {
  /** The files last handed to the dialog, if any since it opened. */
  readonly files: ReliefFiles | null;
  /** Coarser than the relief will be. */
  readonly preview: ShapePreview | null;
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

  setPreview(preview: ShapePreview | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
