// Create a shape (#259): the dialog's shape, and the preview of it in the
// viewport while the dialog is open.
import type { PrimitiveMesh, PrimitiveShapeKind } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import type { Vec3 } from "../../../io/mesh-data";

/** What the viewport previews: the generated mesh at the dialog's centre and rotation. */
export interface CreatePreview {
  readonly mesh: PrimitiveMesh;
  readonly centre: Vec3;
  /** Euler XYZ degrees. */
  readonly rotationDeg: Vec3;
}

export interface CreateState {
  /** The dialog's shape, and the one it opens on the next time. */
  readonly kind: PrimitiveShapeKind;
  /** Counts the openings: the dialog starts afresh on each. */
  readonly session: number;
  readonly preview: CreatePreview | null;
}

export class CreateTool extends ShowcaseTool<CreateState> {
  readonly id = "create";

  constructor(editor: Editor) {
    super(editor, { kind: "box", session: 0, preview: null });
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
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

  setPreview(preview: CreatePreview | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
