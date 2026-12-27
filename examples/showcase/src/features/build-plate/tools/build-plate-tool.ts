// The build plate (#266): packs meshes on it, and makes copies of one. The plate
// itself is a setting of the view: it shows whichever tool is open.
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { plural } from "../../../shared/domain/repair-metrics";
import { arrangeMeshes, type ArrangeScope, arrangeTargets, describeArrange, meshVisible } from "../ux/arrange";
import { type CloneLayout, cloneMesh, cloneProblem, DEFAULT_CLONE_LAYOUT } from "../ux/multi-clone";
import { plateProblem } from "../ux/plate";

export interface BuildPlateState {
  /** The meshes that Arrange takes. */
  readonly scope: ArrangeScope;
  /** How many copies of a mesh are made, and where they stand. */
  readonly layout: CloneLayout;
  /** Which meshes the last Arrange left where they were: a line for each reason. */
  readonly left: readonly string[];
}

export class BuildPlateTool extends EditorTool<BuildPlateState> {
  readonly id = "buildPlate";
  override readonly commands = {
    arrange: this.command({
      label: "Arrange on Plate",
      on: ({ scope }) => {
        const targets = this.targets(scope);
        return targets.length > 0 && plateProblem(this.#plate) === null ? targets : null;
      },
      detail: (targets) => (targets.length === 1 ? targets[0].name : `${targets.length} items`),
      // It leaves the locked ones where they are, and says so.
      changes: (targets) => targets.filter((item) => !item.locked),
      run: async (targets) => {
        const { document, store, view } = this.editor;
        view.setBuildPlate({ visible: true });
        const items = targets.flatMap(({ mesh }) => document.itemOf(mesh) ?? []);
        const done = await arrangeMeshes({ store, app: document, items, plate: this.#plate });
        const { text, left } = describeArrange(done);
        return { value: done, text, state: { left } };
      },
    }),
    /** Only of a mesh that is selected: it adds as much as is asked for, and at once. */
    clone: this.command({
      label: "Clone Mesh",
      on: ({ layout }) => {
        const item = this.editor.selectedItem;
        return item !== null && cloneProblem(layout, item.triangles) === null ? item : null;
      },
      changes: () => [],
      run: async (item, { layout }) => {
        const { document, store } = this.editor;
        const copies = await cloneMesh({ store, app: document, item, layout, up: this.#plate.up });
        const made = plural(copies.length, "copy", "copies");
        return { value: copies, text: `Added ${made} of ${item.name}, selected with it` };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { scope: "selected", layout: DEFAULT_CLONE_LAYOUT, left: [] });
  }

  /** The meshes that Arrange takes with `scope`, as they are listed. */
  targets(scope: ArrangeScope): readonly Item[] {
    const { document, selectedMesh, store } = this.editor;
    const { items, multi } = document.getSnapshot();
    return arrangeTargets(scope, items, multi, selectedMesh, (mesh) => meshVisible(store, mesh));
  }

  setScope(scope: ArrangeScope): void {
    this.patch({ scope });
  }

  setLayout(change: Partial<CloneLayout>): void {
    this.patch({ layout: { ...this.getSnapshot().layout, ...change } });
  }

  override clearReport(): void {
    super.clearReport();
    if (this.getSnapshot().left.length > 0) {
      this.patch({ left: [] });
    }
  }

  get #plate() {
    return this.editor.view.getSnapshot().buildPlate;
  }
}
