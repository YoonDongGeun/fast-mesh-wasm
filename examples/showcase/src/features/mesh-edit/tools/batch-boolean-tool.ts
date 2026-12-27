// The boolean of any number of meshes (#254): those that were shift-clicked, the
// first of them against the others.
import type { BooleanMethod, BooleanOp } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { runBatchBoolean } from "../../../engine/workbench-ops";
import { batchBlocked, batchInputs, describeBatchBoolean } from "../ux/batch-boolean";

export interface BatchBooleanSettings {
  readonly op: BooleanOp;
  readonly method: BooleanMethod;
  /** Leave them as they are, and add the result as a new mesh. */
  readonly keepInputs: boolean;
}

export class BatchBooleanTool extends EditorTool<BatchBooleanSettings> {
  readonly id = "batchBoolean";
  override readonly commands = {
    combine: this.command({
      label: "Multi-mesh boolean",
      on: () => {
        const { inputs } = this;
        return batchBlocked(inputs.length) === null ? inputs : null;
      },
      detail: (inputs) => `${inputs.length} meshes`,
      changes: (inputs, { keepInputs }) => (keepInputs ? [] : inputs),
      run: async (inputs, { op, method, keepInputs }) => {
        const { store, document: app } = this.editor;
        const made = await runBatchBoolean({ store, app, inputs, op, method, keepInputs });
        const { name, triangles } = made;
        const text = describeBatchBoolean({ op, inputs: inputs.length, name, triangles, keptInputs: keepInputs });
        return { value: made, text };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { op: "union", method: "manifold", keepInputs: true });
  }

  /** The meshes it combines, the first one clicked first. */
  get inputs(): readonly Item[] {
    const { multi, items } = this.editor.document.getSnapshot();
    return batchInputs(multi, this.editor.selectedMesh, items);
  }

  set(change: Partial<BatchBooleanSettings>): void {
    this.patch(change);
  }
}
