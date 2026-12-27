// The boolean of two meshes: what A has with B, without it, or what both have.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { type BooleanOperation, runBooleanCsg } from "../../../engine/workbench-ops";

export interface BooleanSettings {
  /** A and B, as they were picked; `null` for the tool to choose. */
  readonly target: MeshHandle | null;
  readonly source: MeshHandle | null;
  readonly op: BooleanOperation;
  /** Leave both as they are, and add the result as a new mesh. */
  readonly keepOriginals: boolean;
}

/** `current` while it is another mesh than `primary`, or else the first that is; the only mesh there is, if it must be. */
export function pickOtherMesh(items: readonly Item[], primary: Item | null, current: MeshHandle | null): Item | null {
  const others = items.filter((item) => item !== primary);
  return others.find((item) => item.mesh === current) ?? others[0] ?? items[0] ?? null;
}

export class BooleanTool extends EditorTool<BooleanSettings> {
  readonly id = "boolean";
  override readonly commands = {
    combine: this.command({
      label: "Boolean",
      on: () => {
        const { target, source } = this;
        return target === null || source === null || target === source ? null : { target, source };
      },
      detail: ({ target, source }, { op }) => `${target.name} ${op} ${source.name}`,
      changes: ({ target, source }, { keepOriginals }) => (keepOriginals ? [] : [target, source]),
      run: async ({ target, source }, { op, keepOriginals }) => {
        const { store, document: app } = this.editor;
        const made = await runBooleanCsg({ store, app, target, source, op, keepOriginals });
        return { value: made, text: `${made.name}: ${made.triangles.toLocaleString()} triangles` };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { target: null, source: null, op: "union", keepOriginals: true });
  }

  /** A: the mesh picked, or else the one the panels are about. */
  get target(): Item | null {
    const { target } = this.getSnapshot();
    return (target === null ? undefined : this.editor.document.itemOf(target)) ?? this.workItem;
  }

  /** B: the mesh picked, or else the first that is not A. */
  get source(): Item | null {
    return pickOtherMesh(this.editor.document.getSnapshot().items, this.target, this.getSnapshot().source);
  }

  set(change: Partial<BooleanSettings>): void {
    this.patch(change);
  }

  override forget(mesh: MeshHandle): void {
    const { target, source } = this.getSnapshot();
    if (mesh === target || mesh === source) {
      this.patch({ target: mesh === target ? null : target, source: mesh === source ? null : source });
    }
  }
}
