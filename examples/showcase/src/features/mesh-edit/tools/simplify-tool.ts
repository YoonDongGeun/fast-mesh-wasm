// Fewer triangles, or four times as many: Simplify and Subdivide.
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { hasTriangles, trianglesOf } from "../../../engine/ops/live-triangles";
import { runSimplify, runSubdivide } from "../../../engine/workbench-ops";
import { describeReport } from "../../../shared/domain/repair-metrics";

export interface SimplifySettings {
  /** Whether Simplify leaves a share of the triangles, or so many of them. */
  readonly goal: "percent" | "count";
  readonly percent: number;
  readonly count: number;
  /** Leave the open boundaries as they are. */
  readonly preserveBoundary: boolean;
  /** How often Subdivide makes four triangles of each. */
  readonly levels: number;
}

/** How many triangles Simplify leaves of `triangles`: one at least. */
export function simplifyTarget(triangles: number, { goal, percent, count }: SimplifySettings): number {
  return goal === "count" ? count : Math.max(1, Math.round((triangles * percent) / 100));
}

export class SimplifyTool extends EditorTool<SimplifySettings> {
  readonly id = "simplify";
  override readonly commands = {
    simplify: this.command({
      label: "Simplify",
      on: () => {
        const item = this.workItem;
        return item !== null && hasTriangles(this.scene, item.mesh) ? item : null;
      },
      run: async ({ mesh }, settings) => {
        const { store, view } = this.editor;
        const { preserveBoundary } = settings;
        const targetTriangles = simplifyTarget(trianglesOf(this.scene, mesh), settings);
        const done = await runSimplify({ store, mesh, targetTriangles, preserveBoundary });
        return { value: done, text: describeReport("simplify", done, view.getSnapshot().units) };
      },
    }),
    subdivide: this.command({
      label: "Subdivide",
      run: async ({ mesh }, { levels }) => {
        const { store, view } = this.editor;
        const done = await runSubdivide({ store, mesh, levels });
        return { value: done, text: describeReport("subdivide", done, view.getSnapshot().units) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { goal: "percent", percent: 50, count: 500, preserveBoundary: true, levels: 1 });
  }

  set(change: Partial<SimplifySettings>): void {
    const { percent, count } = { ...this.getSnapshot(), ...change };
    this.patch({
      ...change,
      percent: Math.min(100, Math.max(1, percent)),
      count: Math.max(1, Math.round(count)),
    });
  }
}
