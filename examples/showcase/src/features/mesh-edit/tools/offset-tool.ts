// Offset and shell: the surface moved out or in, or given a wall.
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { type OffsetModeAlgorithm, runOffset, runShell } from "../../../engine/workbench-ops";
import { describeReport } from "../../../shared/domain/repair-metrics";

export interface OffsetSettings {
  /** How far the surface moves; below 0 it goes in. */
  readonly distance: number;
  readonly algorithm: OffsetModeAlgorithm;
  /** The voxel size as typed; empty for automatic. */
  readonly voxelSize: string;
  /** How thick a wall Shell makes. */
  readonly wall: number;
}

/** Whether the offset goes by a grid of voxels: at distance 0 it then remeshes. */
export function isVoxelOffset(algorithm: OffsetModeAlgorithm): boolean {
  return algorithm === "bvhSdf" || algorithm === "fhEdt";
}

/** Whether Offset cannot run: with no distance, unless it goes by voxels, and with a voxel size that is none. */
export function offsetBlocked({ algorithm, distance, voxelSize }: Omit<OffsetSettings, "wall">): boolean {
  return isVoxelOffset(algorithm) ? voxelSize !== "" && !(Number(voxelSize) > 0) : distance === 0;
}

export class OffsetTool extends EditorTool<OffsetSettings> {
  readonly id = "offset";
  override readonly commands = {
    offset: this.command({
      label: "Offset",
      on: (settings) => (offsetBlocked(settings) ? null : this.workItem),
      run: async ({ mesh }, { distance, algorithm, voxelSize: typed }) => {
        const { store, view } = this.editor;
        const voxelSize = typed === "" ? undefined : Number(typed);
        const done = await runOffset({ store, mesh, distance, algorithm, voxelSize });
        return { value: done, text: describeReport("offset", done, view.getSnapshot().units) };
      },
    }),
    shell: this.command({
      label: "Shell",
      on: ({ wall }) => (wall > 0 ? this.workItem : null),
      run: async ({ mesh }, { wall }) => {
        const { store, view } = this.editor;
        const done = await runShell({ store, mesh, thickness: wall });
        return { value: done, text: describeReport("shell", done, view.getSnapshot().units) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { distance: 0.5, algorithm: "auto", voxelSize: "", wall: 1 });
  }

  set(change: Partial<OffsetSettings>): void {
    this.patch(change);
  }
}
