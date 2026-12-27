// The drain hole (#236): punched where a surface is clicked, or through the
// middle of the top. Its numbers stay as they were left.
import type { MeshHandle } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import {
  DEFAULT_DRAIN,
  describeDrainResult,
  type DrainParams,
  executeDrainHoleAtHit,
  findCenterSurfaceHit,
} from "../ux/drain-hole";
import type { SurfacePoint } from "../ux/surface-orientation";
import { type SurfaceClick, SurfaceClickTool } from "./surface-click-tool";

export class DrainTool extends EditorTool<DrainParams> {
  readonly id = "drain";
  readonly hole = new SurfaceClickTool(this.editor, {
    id: "drainHole",
    hint: "Click mesh surface to punch drain hole · Esc disarms",
    press: (click) => void this.commands.punch.execute(click),
  });
  override readonly subTools = [this.hole];
  override readonly commands = {
    /** Where a surface was clicked, or through the middle of the top of the mesh. */
    punch: this.command({
      label: "Drain Hole",
      on: (_params, click?: SurfaceClick) => click ?? (this.workItem && { item: this.workItem, at: null }),
      run: async ({ item: { mesh, name }, at }, params) => {
        const { store, document: app } = this.editor;
        const { point: hitPoint, normal: hitNormal } = at === null ? await this.#topOf(mesh) : at();
        const target = { target: mesh, targetName: name, hitPoint, hitNormal };
        const done = await executeDrainHoleAtHit({ store, app, ...target, params });
        return { value: done, text: describeDrainResult(done) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, DEFAULT_DRAIN);
  }

  /** A click changes a mesh at once: none is waited for until it is asked for. */
  override initialSubTool(): null {
    return null;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.clearReport();
  }

  set(change: Partial<DrainParams>): void {
    const next = { ...this.getSnapshot(), ...change };
    this.patch({
      ...change,
      diameter: Math.max(0.2, next.diameter),
      depth: Math.max(0.2, next.depth),
      outerChamfer: Math.max(0, next.outerChamfer),
      taperDeg: Math.min(45, Math.max(0, next.taperDeg)),
    });
  }

  async #topOf(mesh: MeshHandle): Promise<SurfacePoint> {
    const at = await findCenterSurfaceHit(this.scene, mesh);
    if (at === null) {
      throw new Error("Could not find a surface point on the active mesh.");
    }
    return at;
  }
}
