// A path over the selected mesh (#252): each click adds the shortest way there
// along the surface, and one on the first point closes the loop. A closed loop
// can cut the mesh, which uses the path up; a path can be kept as a polyline.
import type { MeshHandle, RayHit } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import { describeKept, EDIT_POLYLINES, keepPath } from "../../polylines/ux/polyline-actions";
import { splitAlongPath, type TrimKeep, trimAlongPath } from "../ux/surface-path-actions";
import {
  canClose,
  closePath,
  extendPath,
  legErrorMessage,
  type PathLeg,
  pathTapAction,
  pickFromHit,
  startPath,
  type SurfacePath,
  type SurfacePick,
  traceLeg,
  undoPathPoint,
} from "../ux/surface-paths";
import type { InspectMetrologyTool } from "./inspect-metrology-tool";
import { SelectedMeshClicks } from "./selected-mesh-clicks";

export interface SurfacePathState {
  readonly mesh: MeshHandle | null;
  readonly path: SurfacePath | null;
  /** The engine is looking for the way to the point clicked last. */
  readonly tracing: boolean;
  /** Why the last click or cut did nothing. */
  readonly error: string | null;
  /** What the last cut or Keep did. */
  readonly status: string | null;
}

const NOTHING = { mesh: null, path: null, error: null, status: null } as const;

/** What the edits that cut along the path are called. */
export const PATH_CUTS = { trim: "Trim Along Path", split: "Split Along Path" } as const;

export class SurfacePathTool extends SelectedMeshClicks<SurfacePathState> {
  readonly id = "path";
  #tracing = new AbortController();

  constructor(private readonly metrology: InspectMetrologyTool) {
    super(metrology.editor, { ...NOTHING, tracing: false });
  }

  override hint(): string {
    return "Click points on the selected mesh to draw a path · click the first point to close it · Esc stops";
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.patch({ error: null, status: null });
  }

  protected override land(hit: RayHit): void | Promise<void> {
    const pick = pickFromHit(this.scene, hit);
    const action = pathTapAction(this.getSnapshot().path, pick);
    switch (action.kind) {
      case "start":
        this.patch({ mesh: hit.mesh, path: startPath(pick), error: null });
        return;
      case "extend":
        return this.#trace(action.from, pick, (path, leg) => extendPath(path, pick, leg));
      case "close":
        return this.#trace(action.from, action.to, closePath);
      case "ignore":
        if (action.reason !== null) {
          this.patch({ error: action.reason });
        }
    }
  }

  /** Leads the path back to its first point, once the clicks so far are on it. */
  closeLoop(): void {
    this.inTurn(() => {
      const { path } = this.getSnapshot();
      if (path !== null && canClose(path)) {
        return this.#trace(path.points[path.points.length - 1], path.points[0], closePath);
      }
    });
  }

  /** Gives up the way to the point clicked last. */
  cancelTracing(): void {
    this.#tracing.abort();
  }

  /** Takes back the last point; of a closed loop, that it is closed. */
  undoPoint(): void {
    this.cancelTracing();
    const { path } = this.getSnapshot();
    const rest = path === null ? null : undoPathPoint(path);
    this.patch(rest === null ? { mesh: null, path: null, error: null } : { path: rest, error: null });
  }

  override clear(): void {
    this.cancelTracing();
    this.patch(NOTHING);
  }

  /** Cuts one side of the loop off the mesh. */
  trim(keep: TrimKeep): Promise<void> {
    return this.#cut(PATH_CUTS.trim, async ({ mesh }, path) => {
      const { triangles } = await trimAlongPath(this.editor.store, mesh, path, keep);
      return `Trimmed along the loop: kept the ${keep} (${triangles} triangles).`;
    });
  }

  /** Makes a mesh of its own of what is inside the loop. */
  split(): Promise<void> {
    return this.#cut(PATH_CUTS.split, async (item, path) => {
      const { inside, insideTriangles, outsideTriangles } = await splitAlongPath(
        this.editor.store,
        this.editor,
        item,
        path,
      );
      return (
        `Split along the loop: "${item.name}" keeps the outside (${outsideTriangles} triangles) ` +
        `and "${inside.name}" holds the inside (${insideTriangles}).`
      );
    });
  }

  /** Lists the path as a polyline. It stays here too. */
  keep(): void {
    const { document, runner, store } = this.editor;
    const { mesh, path } = this.getSnapshot();
    const item = mesh === null ? undefined : document.itemOf(mesh);
    if (item === undefined) {
      return;
    }
    const onError = (err: unknown) => this.#failed(err);
    runner.runSync({ label: EDIT_POLYLINES, detail: `${item.name} path`, onError }, () => {
      this.patch({ status: describeKept(keepPath(document, store, path, item.name)), error: null });
    });
  }

  async #trace(
    from: SurfacePick,
    to: SurfacePick,
    join: (path: SurfacePath, leg: PathLeg) => SurfacePath,
  ): Promise<void> {
    const { mesh, path } = this.getSnapshot();
    if (mesh === null || path === null) {
      return;
    }
    const { signal } = (this.#tracing = new AbortController());
    this.patch({ tracing: true });
    const { method } = this.metrology.getSnapshot();
    const [leg] = await Promise.allSettled([traceLeg(this.scene, mesh, from, to, method, signal)]);
    this.patch({ tracing: false });
    if (signal.aborted || this.getSnapshot().path !== path) {
      return;
    }
    this.patch(
      leg.status === "fulfilled"
        ? { path: join(path, leg.value), error: null }
        : { error: legErrorMessage(leg.reason) },
    );
  }

  async #cut(label: string, run: (item: Item, path: SurfacePath) => Promise<string>): Promise<void> {
    const { document, toolbox } = this.editor;
    const { mesh } = this.getSnapshot();
    const item = mesh === null ? undefined : document.itemOf(mesh);
    if (item === undefined) {
      return;
    }
    if (this.isOn) {
      toolbox.back();
    }
    this.patch({ error: null, status: null });
    const onError = (err: unknown) => this.#failed(err);
    const status = await this.metrology.cut({ label, detail: item.name, onError }, () => {
      const { path } = this.getSnapshot();
      if (path === null) {
        throw new Error("The mesh has changed: draw the loop again.");
      }
      return run(document.itemOf(item.mesh) ?? item, path);
    });
    if (status !== undefined) {
      this.patch({ status });
    }
  }

  #failed(err: unknown): void {
    this.patch({ error: err instanceof Error ? err.message : String(err) });
  }
}
