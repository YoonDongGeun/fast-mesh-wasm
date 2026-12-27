// A path over the selected mesh (#252): each click adds the shortest way there
// along the surface, and one on the first point closes the loop. A closed loop
// can cut the mesh, which uses the path up; a path can be kept as a polyline.
import type { MeshHandle, RayHit } from "fast-mesh-wasm";
import type { Item } from "../../../editor-core/document/types";
import { describeKept, keepPath } from "../../polylines/ux/polyline-actions";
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
  /** Why the last click did nothing. */
  readonly error: string | null;
}

const NOTHING = { mesh: null, path: null, error: null } as const;

export class SurfacePathTool extends SelectedMeshClicks<SurfacePathState> {
  readonly id = "path";
  override readonly commands = {
    /** Cuts one side of the loop off the mesh. */
    trim: this.command({
      label: "Trim Along Path",
      on: (_state, keep: TrimKeep) => {
        const item = this.#loopItem;
        return item === null ? null : { item, keep };
      },
      run: async ({ item, keep }) => {
        const loop = this.#beginCut();
        const { triangles } = await trimAlongPath(this.editor.store, item.mesh, loop, keep);
        return { text: `Kept the ${keep} (${triangles} triangles).` };
      },
    }),
    /** Makes a mesh of its own of what is inside the loop. */
    split: this.command({
      label: "Split Along Path",
      on: () => this.#loopItem,
      run: async (item) => {
        const loop = this.#beginCut();
        const parts = await splitAlongPath(this.editor.store, this.editor, item, loop);
        const { inside, insideTriangles, outsideTriangles } = parts;
        return {
          text:
            `"${item.name}" keeps the outside (${outsideTriangles} triangles) ` +
            `and "${inside.name}" holds the inside (${insideTriangles}).`,
        };
      },
    }),
    /** Lists the path as a polyline. It stays here too. */
    keep: this.command({
      label: "Keep Path",
      on: ({ path }) => (path !== null && path.legs.length > 0 ? this.#item : null),
      detail: ({ name }) => `${name} path`,
      changes: () => [],
      run: async ({ name }, { path }) => {
        const { document, store } = this.editor;
        return { text: describeKept(keepPath(document, store, path, name)) };
      },
    }),
  };
  #tracing = new AbortController();

  constructor(private readonly metrology: InspectMetrologyTool) {
    super(metrology.editor, { ...NOTHING, tracing: false });
  }

  override hint(): string {
    return "Click points on the selected mesh to draw a path · click the first point to close it · Esc stops";
  }

  override onOpen(signal: AbortSignal): void {
    super.onOpen(signal);
    this.clearReport();
    this.patch({ error: null });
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
    this.clearReport();
    this.patch(NOTHING);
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

  /** The mesh that the path is on. */
  get #item(): Item | null {
    const { mesh } = this.getSnapshot();
    return mesh === null ? null : (this.editor.document.itemOf(mesh) ?? null);
  }

  /** The mesh that can be cut along the path: the path is a loop. */
  get #loopItem(): Item | null {
    const { path, tracing } = this.getSnapshot();
    return path !== null && path.closed && !tracing ? this.#item : null;
  }

  /** The loop to cut along. It is drawn no further. */
  #beginCut(): SurfacePath {
    if (this.isOn) {
      this.editor.toolbox.back();
    }
    this.metrology.beginCut();
    const { path } = this.getSnapshot();
    if (path === null) {
      throw new Error("The mesh has changed: draw the loop again.");
    }
    return path;
  }
}
