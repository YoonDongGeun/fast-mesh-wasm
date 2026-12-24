// Segment & Cut: two points for a straight cut, or seeds for parts.
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";

export class SegmentCutTool extends ShowcaseTool {
  readonly id = "segmentCut";

  constructor(editor: Editor) {
    super(editor, {});
  }

  override onClose(): void {
    this.editor.pointer.dismissKind("segmentCut");
  }
}
