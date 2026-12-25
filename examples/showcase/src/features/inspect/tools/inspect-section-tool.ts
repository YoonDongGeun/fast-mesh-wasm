// The section plane and the clip box, which cut open what the viewport shows.
// Both belong to the document and stay when the tool is closed, the plane with
// its handles. There is nothing to click: which of the two is on only says
// whose controls the panel shows.
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";

class Controls extends ShowcaseTool {
  override readonly viewport = { keepsSelection: true };

  constructor(
    editor: Editor,
    readonly id: string,
  ) {
    super(editor, {});
  }
}

export class InspectSectionTool extends ShowcaseTool {
  readonly id = "inspectSection";
  override readonly subTools = [new Controls(this.editor, "section"), new Controls(this.editor, "clip")];

  constructor(editor: Editor) {
    super(editor, {});
  }
}
