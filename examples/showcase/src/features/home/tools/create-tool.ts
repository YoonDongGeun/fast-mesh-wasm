// Create a shape (#259): the dialog's shape, and the preview of it in the
// viewport while the dialog is open.
import type { PrimitiveShapeKind } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import type { ShapePreview } from "../../../shared/domain/shape-preview";

export interface CreateState {
  /** The dialog's shape, and the one it opens on the next time. */
  readonly kind: PrimitiveShapeKind;
  /** Counts the openings: the dialog starts afresh on each. */
  readonly session: number;
  readonly preview: ShapePreview | null;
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

  setPreview(preview: ShapePreview | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
