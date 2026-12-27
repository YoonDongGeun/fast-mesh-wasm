// The section plane and the clip box, which cut open what the viewport shows.
// Both belong to the document and stay when the tool is closed, the plane with
// its handles. There is nothing to click: which of the two is on only says
// whose controls the panel shows.
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { describeKept, keepSection } from "../../polylines/ux/polyline-actions";

class Controls extends EditorTool {
  override readonly viewport = { keepsSelection: true };

  constructor(
    editor: Editor,
    readonly id: string,
  ) {
    super(editor, {});
  }
}

export class InspectSectionTool extends EditorTool {
  readonly id = "inspectSection";
  override readonly subTools = [new Controls(this.editor, "section"), new Controls(this.editor, "clip")];
  override readonly commands = {
    /** Lists the lines along which the plane cuts the meshes as polylines. */
    keep: this.command({
      label: "Keep Section",
      on: () => this.editor.document.getSnapshot().inspectSection,
      detail: () => "Section",
      changes: () => [],
      run: async (section) => {
        const { document, store } = this.editor;
        return { text: describeKept(keepSection(document, store, this.scene, section)) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, {});
  }
}
