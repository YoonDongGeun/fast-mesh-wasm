// Image to relief (#267): the files the dialog was handed (dropped on the page,
// say), the preview of its relief in the viewport, and adding the relief to the
// scene.
import type { Heightfield, PlacementInput } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { ADD_MESH } from "../../../engine/ops/create-mesh";
import { runAddRelief } from "../../../engine/workbench-ops";
import type { ShapePreview } from "../../../shared/domain/shape-preview";
import type { ReliefFiles } from "../ux/relief-files";

export interface ReliefState {
  /** The files last handed to the dialog, if any since it opened. */
  readonly files: ReliefFiles | null;
  /** Coarser than the relief will be. */
  readonly preview: ShapePreview | null;
}

/** A relief for the scene, and where and as what it lands. */
export interface ReliefToAdd {
  readonly name: string;
  /** On its way already: the image goes with the dialog, which may be closed while the command waits its turn. */
  readonly field: Promise<Heightfield>;
  readonly placement: PlacementInput;
}

export class ReliefTool extends EditorTool<ReliefState> {
  readonly id = "relief";
  override readonly commands = {
    create: this.command({
      label: ADD_MESH,
      on: (_state, wanted: ReliefToAdd) => wanted,
      detail: ({ name }) => name,
      changes: () => [],
      run: async ({ name, field, placement }) => {
        const { store, document: app } = this.editor;
        const { item } = await runAddRelief({ store, app, name, field: await field, placement });
        return { value: item };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { files: null, preview: null });
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.clearReport();
  }

  override onClose(): void {
    this.patch({ files: null, preview: null });
  }

  /** Hands files to the dialog. */
  take(files: ReliefFiles): void {
    this.patch({ files });
  }

  setPreview(preview: ShapePreview | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
