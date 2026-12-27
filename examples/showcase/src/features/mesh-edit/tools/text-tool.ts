// Text (#260): the preview of the dialog's text in the viewport, and adding it
// to the scene as a mesh. The text itself is the Surface Stamp's: the dialog and
// the stamp write the same letters.
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { ADD_MESH, addPrimitive, allLanded, type CreatePlacement } from "../../../engine/ops/create-mesh";
import type { ShapePreview } from "../../../shared/domain/shape-preview";
import type { TypefaceFont } from "../ux/text-font";
import { buildTextMesh, type TextMesh, type TextParams } from "../ux/text-mesh";

/** A text for the scene, and where and as what it lands. */
export interface TextToAdd {
  readonly font: TypefaceFont;
  readonly text: TextParams;
  readonly place: CreatePlacement;
  /** The mesh of the text, if there is one already. */
  readonly built?: TextMesh;
}

export class TextTool extends EditorTool<{ readonly preview: ShapePreview | null }> {
  readonly id = "text";
  override readonly commands = {
    create: this.command({
      label: ADD_MESH,
      on: (_state, wanted: TextToAdd) => wanted,
      detail: ({ place }) => place.name,
      changes: () => [],
      run: async ({ font, text, place, built }) => {
        const { store, document } = this.editor;
        const mesh = built ?? buildTextMesh(font, text, { centreZ: true });
        if (mesh.indices.length === 0) {
          throw new Error("The text has no letters to build.");
        }
        const added = addPrimitive(store, document, mesh, place);
        await allLanded(store, document, [added]);
        return { value: added };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, { preview: null });
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.clearReport();
  }

  override onClose(): void {
    this.setPreview(null);
  }

  setPreview(preview: ShapePreview | null): void {
    if (preview !== this.getSnapshot().preview) {
      this.patch({ preview });
    }
  }
}
