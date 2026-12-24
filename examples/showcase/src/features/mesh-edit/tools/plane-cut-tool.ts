// The plane cut: a plane to drag in the viewport, with its numbers in the panel.
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";

export class PlaneCutTool extends ShowcaseTool {
  readonly id = "planeCut";

  constructor(editor: Editor) {
    super(editor, {});
  }

  override onClose(): void {
    const { toolState } = this.editor;
    if (toolState.getSnapshot().planeCutPreview !== null) {
      toolState.setPlaneCutPreview(null);
    }
  }
}
