// The isotropic remesh (#254): triangles of about one size all over the mesh.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { hasTriangles } from "../../../engine/ops/live-triangles";
import { runIsotropicRemesh } from "../../../engine/workbench-ops";
import {
  DEFAULT_CREASE_ANGLE_DEG,
  DEFAULT_REMESH_ITERATIONS,
  defaultTargetEdge,
  describeIsotropicRemesh,
  edgeStats,
  type IsotropicRemeshFields,
  isotropicRemeshOptions,
  remeshBlocked,
} from "../ux/isotropic-remesh";

export interface RemeshSettings extends Readonly<Omit<IsotropicRemeshFields, "targetEdge">> {
  /** The edge length asked for, and the mesh that it is for: any other has the mean of its own edges. */
  readonly edge: { readonly mesh: MeshHandle; readonly length: number } | null;
}

export class RemeshTool extends EditorTool<RemeshSettings> {
  readonly id = "remesh";
  override readonly commands = {
    remesh: this.command({
      label: "Isotropic remesh",
      on: () => {
        const item = this.workItem;
        if (item === null || !hasTriangles(this.scene, item.mesh)) {
          return null;
        }
        const asked = this.edgeFor(item.mesh);
        return asked !== null && remeshBlocked(asked) ? null : { item, asked };
      },
      run: async ({ item: { mesh }, asked }, settings) => {
        const { store } = this.editor;
        const views = this.scene.views(mesh);
        // The mean one is of the edges that the mesh has when its turn comes.
        const targetEdge = asked ?? defaultTargetEdge(edgeStats(views.positions(), views.indices()).meanEdge);
        if (remeshBlocked(targetEdge)) {
          throw new Error("There are no triangles left to remesh.");
        }
        const options = isotropicRemeshOptions({ ...settings, targetEdge });
        const done = await runIsotropicRemesh({ store, mesh, options });
        return { value: done, text: describeIsotropicRemesh(done) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, {
      edge: null,
      iterations: DEFAULT_REMESH_ITERATIONS,
      lockBoundaries: true,
      preserveCreases: true,
      creaseAngleDeg: DEFAULT_CREASE_ANGLE_DEG,
    });
  }

  /** The edge length asked for this mesh; `null` for the mean of its edges. */
  edgeFor(mesh: MeshHandle): number | null {
    const { edge } = this.getSnapshot();
    return edge?.mesh === mesh ? edge.length : null;
  }

  set(change: Partial<RemeshSettings>): void {
    this.patch(change);
  }

  override forget(mesh: MeshHandle): void {
    if (this.edgeFor(mesh) !== null) {
      this.patch({ edge: null });
    }
  }
}
