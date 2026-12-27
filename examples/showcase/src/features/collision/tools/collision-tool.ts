// Collision: which two meshes are looked at, and a step of one toward the other
// to try the rules. The rules themselves hold whichever tool is open.
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { worldCenter } from "../../../shared/ux/mesh-center";
import { nudgeOffset, summarizeCollisionStepReport } from "../ux/collision-math";
import { type CollisionRules, collisionRulesOf } from "../ux/collision-rules";

export class CollisionTool extends EditorTool {
  readonly id = "collision";
  override readonly commands = {
    /** One step, as far as the rules let it: they hold what is locked and in its way. */
    nudge: this.command({
      label: "Nudge B toward A",
      on: () => (this.pair === null ? null : { item: this.pair.b, toward: this.pair.a }),
      run: async ({ item, toward }) => {
        const { scene } = this;
        if (scene.bounds(toward.mesh) === null || scene.bounds(item.mesh) === null) {
          throw new Error("Empty mesh cannot be nudged.");
        }
        const at = scene.placement(item.mesh);
        const step = nudgeOffset(worldCenter(scene, toward.mesh), worldCenter(scene, item.mesh));
        const translation = at.translation.map((x, k) => x + step[k]) as [number, number, number];
        const report = await scene.moveWithCollision(item.mesh, { ...at, translation }, true);
        return { value: report, text: summarizeCollisionStepReport(report) };
      },
    }),
  };
  /** What the engine goes by when one mesh is moved into another. */
  readonly rules: CollisionRules = collisionRulesOf(this.editor);

  constructor(editor: Editor) {
    super(editor, {});
  }

  /** The two meshes that are picked; `null` unless there are two. */
  get pair(): { readonly a: Item; readonly b: Item } | null {
    const { document } = this.editor;
    const { collision } = document.getSnapshot();
    const [a, b] = [collision.a, collision.b].map((mesh) => (mesh === null ? undefined : document.itemOf(mesh)));
    return a === undefined || b === undefined || a === b ? null : { a, b };
  }
}
