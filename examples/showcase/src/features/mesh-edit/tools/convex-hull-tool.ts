// The convex hull of a mesh, or of several together, as a new mesh.
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { runConvexHull } from "../../../engine/workbench-ops";
import { describeHull, hullMeshName, hullSources } from "../../../shared/domain/repair-metrics";

export class ConvexHullTool extends EditorTool {
  readonly id = "convexHull";
  override readonly commands = {
    hull: this.command({
      label: "Convex hull",
      on: () => (this.sources.length === 0 ? null : this.sources),
      detail: hullMeshName,
      changes: () => [],
      run: async (sources) => {
        const { store, document: app } = this.editor;
        const made = await runConvexHull({ store, app, name: hullMeshName(sources), sources });
        return { value: made, text: describeHull({ ...made, name: made.item.name }) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, {});
  }

  /** The meshes it goes around: the shift-clicked ones, or else the one the panels are about. */
  get sources(): readonly Item[] {
    const { items, multi } = this.editor.document.getSnapshot();
    return hullSources(items, multi, this.workItem);
  }
}
