// The surface stamp (#236): a built-in shape, a text or another mesh, pressed
// onto a surface where it is clicked. Its settings stay as they were left, and
// so does the text, which is also what the Text dialog writes.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { DEFAULT_STAMP, executePlaceStampAtHit, type StampParams } from "../ux/surface-stamp";
import type { TextParams } from "../ux/text-params";
import { type SurfaceClick, SurfaceClickTool } from "./surface-click-tool";

/** The two ways a text goes onto a surface: out of it, or into it. */
export type TextStampMode = "embedUnion" | "engraveSubtract";

export class StampTool extends EditorTool<StampParams> {
  readonly id = "stamp";
  readonly place = new SurfaceClickTool(this.editor, {
    id: "placeStamp",
    hint: "Click mesh surface to align and place stamp · Esc disarms",
    press: (click) => void this.commands.stamp.execute(click),
    skips: (mesh) => {
      const { stampSource, stampMesh } = this.getSnapshot();
      return stampSource === "sceneMesh" && mesh === stampMesh;
    },
  });
  override readonly subTools = [this.place];
  override readonly commands = {
    /** Where a surface was clicked. */
    stamp: this.command({
      label: "Surface Stamp",
      on: (_params, click?: SurfaceClick) => click ?? null,
      changes: ({ item }, { mode }) => (mode === "keepSeparate" ? [] : [item]),
      run: async ({ item: { mesh, name }, at }, params) => {
        const { store, document: app } = this.editor;
        const { point: hitPoint, normal: hitNormal } = at();
        await executePlaceStampAtHit({ store, app, target: mesh, targetName: name, hitPoint, hitNormal, params });
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, DEFAULT_STAMP);
  }

  /** A click changes a mesh at once: none is waited for until it is asked for. */
  override initialSubTool(): null {
    return null;
  }

  override forget(mesh: MeshHandle): void {
    if (mesh === this.getSnapshot().stampMesh) {
      this.patch({ stampMesh: null });
    }
  }

  set(change: Partial<StampParams>): void {
    const { uniformScale } = { ...this.getSnapshot(), ...change };
    this.patch({ ...change, uniformScale: Math.max(0.05, uniformScale) });
  }

  setText(change: Partial<TextParams>): void {
    this.patch({ text: { ...this.getSnapshot().text, ...change } });
  }

  /** Stamps with a mesh of the scene; with `null`, with a built-in shape again. */
  takeMesh(stampMesh: MeshHandle | null): void {
    const { stampSource } = this.getSnapshot();
    const without = stampSource === "sceneMesh" ? "peg" : stampSource;
    this.patch({ stampMesh, stampSource: stampMesh === null ? without : "sceneMesh" });
  }

  /** Goes on to a click on a surface, to put the text there; a long line follows a curve. */
  placeText(mode: TextStampMode): void {
    this.patch({ stampSource: "text", mode, conformToSurface: true });
    this.editor.openTool("stamp", "placeStamp");
  }
}
