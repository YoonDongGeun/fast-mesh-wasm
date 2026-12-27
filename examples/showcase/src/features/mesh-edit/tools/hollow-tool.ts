// Hollow Mesh (#236): the inside taken out, for a print that needs less material.
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { describeHollowResult, type HollowFields, hollowOptionsFrom, runHollowMeshOp } from "../ux/hollow";

export class HollowTool extends EditorTool<Readonly<HollowFields>> {
  readonly id = "hollow";
  override readonly commands = {
    hollow: this.command({
      label: "Hollow Mesh",
      run: async ({ mesh }, fields) => {
        const { store } = this.editor;
        const done = await runHollowMeshOp({ store, mesh, options: hollowOptionsFrom(fields) });
        return { value: done, text: describeHollowResult(done) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { wallMm: 1.5, backend: "bvhSdf", voxelSizeText: "", maxVoxels: 524288, capInnerShell: false });
  }

  set(change: Partial<HollowFields>): void {
    const { wallMm } = { ...this.getSnapshot(), ...change };
    this.patch({ ...change, wallMm: Math.max(0.1, wallMm) });
  }
}
