// Create a shape (#259): the dialog's shape, the preview of it in the viewport
// while the dialog is open, and adding it to the scene.
import type { PrimitiveMesh, PrimitiveShape, PrimitiveShapeKind } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import {
  ADD_MESH,
  addPrimitive,
  allLanded,
  type CreatePlacement,
  generateShape,
} from "../../../engine/ops/create-mesh";
import type { ShapePreview } from "../../../shared/domain/shape-preview";

export interface CreateState {
  /** The dialog's shape, and the one it opens on the next time. */
  readonly kind: PrimitiveShapeKind;
  /** Counts the openings: the dialog starts afresh on each. */
  readonly session: number;
  readonly preview: ShapePreview | null;
}

/** A shape for the scene, and where and as what it lands. */
export interface ShapeToAdd {
  readonly shape: PrimitiveShape;
  readonly place: CreatePlacement;
  /** The mesh of the shape, if there is one already. */
  readonly built?: PrimitiveMesh;
}

export class CreateTool extends EditorTool<CreateState> {
  readonly id = "create";
  override readonly commands = {
    create: this.command({
      label: ADD_MESH,
      on: (_state, wanted: ShapeToAdd) => wanted,
      detail: ({ place }) => place.name,
      changes: () => [],
      run: async ({ shape, place, built }) => {
        const { store, document } = this.editor;
        const mesh = built ?? (await generateShape(store.scene, shape));
        const added = addPrimitive(store, document, mesh, place);
        await allLanded(store, document, [added]);
        return { value: added };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { kind: "box", session: 0, preview: null });
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.clearReport();
    this.startWith(this.getSnapshot().kind);
  }

  override onClose(): void {
    this.setPreview(null);
  }

  /** Starts the dialog afresh on `kind`. */
  startWith(kind: PrimitiveShapeKind): void {
    this.patch({ kind, session: this.getSnapshot().session + 1 });
  }

  /** Remembers the dialog's choice for its next opening. */
  setKind(kind: PrimitiveShapeKind): void {
    this.patch({ kind });
  }

  setPreview(preview: ShapePreview | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
