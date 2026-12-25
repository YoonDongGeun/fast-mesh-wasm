// The straight cut: a click at each end of a line, and the plane goes through
// the line and along the view.
import type { Vec3 } from "fast-mesh-wasm";
import type { PointerRay, TapSample, ToolInput } from "fast-mesh-wasm/editor";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import { worldCenter } from "../../../shared/ux/mesh-center";
import {
  computeScreenLineCutPlane,
  executeLineCut,
  LINE_CUT_LABELS,
  type LineCutMode,
  type LineCutPlane,
} from "../ux/segment-cut";
import type { SegmentCutTool } from "./segment-cut-tool";

export interface LineCutState {
  /** The ends of the line that were clicked, in the world. */
  readonly points: readonly Vec3[];
  /** Where the cut will be. `null` with fewer than two points, and for two that are the same. */
  readonly plane: LineCutPlane | null;
  /** Close the mesh along the cut. */
  readonly cap: boolean;
}

/** Where a ray meets the plane through `at` that faces the view. */
function besideMesh(ray: PointerRay, view: Readonly<Vec3>, at: Readonly<Vec3>): Vec3 | null {
  const { origin: o, direction: d } = ray;
  const along = d[0] * view[0] + d[1] * view[1] + d[2] * view[2];
  const depth = (at[0] - o[0]) * view[0] + (at[1] - o[1]) * view[1] + (at[2] - o[2]) * view[2];
  const t = depth / along;
  return Number.isFinite(t) && t >= 0 ? [o[0] + t * d[0], o[1] + t * d[1], o[2] + t * d[2]] : null;
}

export class LineCutTool extends ShowcaseTool<LineCutState> {
  readonly id = "line";
  override readonly viewport = { takesClicks: true, hidesGizmo: true, crosshair: true };
  override readonly input: ToolInput = { onTap: (sample) => this.#click(sample) };
  readonly #tool: SegmentCutTool;

  constructor(tool: SegmentCutTool) {
    super(tool.editor, { points: [], plane: null, cap: true });
    this.#tool = tool;
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.#tool.show("line");
  }

  override hint(): string {
    const { points } = this.getSnapshot();
    if (points.length === 0) {
      return "2-Point Cut: click Point A on or beside the mesh · drag to orbit · Esc pauses";
    }
    if (points.length === 1) {
      return "2-Point Cut: click Point B to preview slicing plane · drag to orbit · Esc pauses";
    }
    return "2-Point Cut ready: click Split into 2 Meshes, Keep A, or Keep B · click again to redraw";
  }

  setCap(cap: boolean): void {
    this.patch({ cap });
  }

  clear(): void {
    if (this.getSnapshot().points.length > 0) {
      this.patch({ points: [], plane: null });
    }
  }

  /** Cuts along the plane, if there is one. */
  async cut(mode: LineCutMode): Promise<void> {
    const { store, document: app } = this.editor;
    const { plane, cap } = this.getSnapshot();
    if (plane === null) {
      return;
    }
    const done = await this.#tool.cut({ label: LINE_CUT_LABELS[mode], failed: "Cut failed" }, (item) =>
      executeLineCut({ store, app, item, plane, mode, cap }),
    );
    if (done === undefined) {
      return;
    }
    if (this.getSnapshot().plane === plane) {
      this.clear();
    }
    const kept = done.report.keptTriangles.toLocaleString();
    const removed = done.report.removedTriangles.toLocaleString();
    const added = done.addedItem === null ? "" : ` · "${done.addedItem.name}"`;
    this.#tool.succeed(
      mode === "split"
        ? `Split into 2 meshes (${kept} + ${removed} tris${added})`
        : `Kept ${kept} tris (removed ${removed})`,
    );
  }

  /** The next end of the line, on what is clicked or beside the mesh at the depth of its middle. */
  #click(sample: TapSample): boolean {
    const { store, scene } = this.editor;
    // The view of the click: the camera may move on before the answer comes.
    const view = scene.camera.pose()?.direction;
    return this.pick(sample, (hit, ray) => {
      const { mesh } = this.#tool.getSnapshot();
      const along = view ?? ray.direction;
      const point = hit?.point ?? (mesh === null ? null : besideMesh(ray, along, worldCenter(store.scene, mesh)));
      if (point === null) {
        return;
      }
      const { points } = this.getSnapshot();
      this.patch(
        points.length === 1
          ? { points: [points[0], point], plane: computeScreenLineCutPlane(points[0], point, along) }
          : { points: [point], plane: null },
      );
    });
  }
}
