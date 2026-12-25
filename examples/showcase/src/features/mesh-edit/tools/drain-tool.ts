// The drain hole (#236): punched where a surface is clicked, or through the
// middle of the top. Its numbers stay as they were left.
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import {
  DEFAULT_DRAIN,
  describeDrainResult,
  type DrainParams,
  executeDrainHoleAtHit,
  findCenterSurfaceHit,
} from "../ux/drain-hole";
import type { SurfacePoint } from "../ux/surface-orientation";
import { SurfaceClickTool } from "./surface-click-tool";

export interface DrainState extends DrainParams {
  /** How the last hole went. */
  readonly report: { readonly text: string; readonly error: boolean } | null;
}

export class DrainTool extends ShowcaseTool<DrainState> {
  readonly id = "drain";
  readonly hole = new SurfaceClickTool(this.editor, {
    id: "drainHole",
    hint: "Click mesh surface to punch drain hole · Esc disarms",
    press: (item, at) => void this.#punch(item, at),
  });
  override readonly subTools = [this.hole];

  constructor(editor: Editor) {
    super(editor, { ...DEFAULT_DRAIN, report: null });
  }

  /** A click changes a mesh at once: none is waited for until it is asked for. */
  override initialSubTool(): null {
    return null;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.patch({ report: null });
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

  /** Punches through the middle of the top. */
  punchCenter(item: Item): Promise<void> {
    return this.#punch(item, async () => {
      const at = await findCenterSurfaceHit(this.scene, item.mesh);
      if (at === null) {
        throw new Error("Could not find a surface point on the active mesh.");
      }
      return at;
    });
  }

  async #punch({ mesh, name }: Item, where: () => SurfacePoint | Promise<SurfacePoint>): Promise<void> {
    const { document, runner, store } = this.editor;
    const params = this.getSnapshot();
    const onError = (err: unknown) =>
      this.patch({ report: { text: err instanceof Error ? err.message : String(err), error: true } });
    const text = await runner.run({ label: "Drain Hole", detail: name, changes: [mesh], onError }, async () => {
      const { point, normal } = await where();
      const targetName = document.itemOf(mesh)?.name ?? name;
      const at = { target: mesh, targetName, hitPoint: point, hitNormal: normal };
      return describeDrainResult(await executeDrainHoleAtHit({ store, app: document, ...at, params }));
    });
    if (text !== undefined) {
      this.patch({ report: { text, error: false } });
    }
  }
}
