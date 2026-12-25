// The surface stamp (#236): a built-in shape, a text or another mesh, pressed
// onto a surface where it is clicked. Its settings stay as they were left, and
// so does the text, which is also what the Text dialog writes.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import type { SurfacePoint } from "../ux/surface-orientation";
import { DEFAULT_STAMP, executePlaceStampAtHit, type StampParams } from "../ux/surface-stamp";
import type { TextParams } from "../ux/text-params";
import { SurfaceClickTool } from "./surface-click-tool";

/** The two ways a text goes onto a surface: out of it, or into it. */
export type TextStampMode = "embedUnion" | "engraveSubtract";

export class StampTool extends ShowcaseTool<StampParams> {
  readonly id = "stamp";
  readonly place = new SurfaceClickTool(this.editor, {
    id: "placeStamp",
    hint: "Click mesh surface to align and place stamp · Esc disarms",
    press: (item, at) => void this.#press(item, at),
    skips: (mesh) => {
      const { stampSource, stampMesh } = this.getSnapshot();
      return stampSource === "sceneMesh" && mesh === stampMesh;
    },
  });
  override readonly subTools = [this.place];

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

  async #press({ mesh, name }: Item, where: () => SurfacePoint): Promise<void> {
    const { document, runner, store } = this.editor;
    const params = this.getSnapshot();
    const changes = params.mode === "keepSeparate" ? [] : [mesh];
    await runner.run({ label: "Surface Stamp", detail: name, changes }, async () => {
      const { point, normal } = where();
      const targetName = document.itemOf(mesh)?.name ?? name;
      const at = { target: mesh, targetName, hitPoint: point, hitNormal: normal };
      await executePlaceStampAtHit({ store, app: document, ...at, params });
    });
  }
}
