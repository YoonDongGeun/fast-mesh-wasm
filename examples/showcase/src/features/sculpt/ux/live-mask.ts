// The painted mask while brushes change its mesh. It names vertices: dabs hold
// those in place, splits between them join them, and once the mesh has lost one
// the mask goes and says so, rather than protect others in its place.
import type { MeshHandle, RepairOp, StretchReport, Vec3 } from "fast-mesh-wasm";
import type { Editor } from "../../../editor-core/editor";
import { inspect } from "../../../editor-core/state/readouts";
import type { SculptMask } from "../../../shared/domain/sculpt-types";
import {
  applyMaskPaintStep,
  inheritedSplits,
  MaskLiveTracker,
  type MaskLiveScene,
  maskMeetsRemesh,
  protectMaskedDab,
} from "./mask-protect";
import { checkMask, invertMaskIds, unionMaskIds } from "./sculpt-mask";
import type { RegionSphere } from "./sculpt-remesh";

const WENT_STALE = "The mask went stale after a topology edit and was cleared — repaint it.";

export class LiveMask {
  readonly #editor: Editor;
  /** Which of the mesh's vertices are still in use, without looking at all of them at every dab. */
  readonly #tracker: MaskLiveTracker;
  #isAttached = false;
  /** The last place that is being painted. */
  #painted: Promise<unknown> = Promise.resolve();

  constructor(editor: Editor) {
    this.#editor = editor;
    this.#tracker = new MaskLiveTracker(editor.store.scene as MaskLiveScene, editor.store);
  }

  /** Follows the scene from here on, for as long as there is an editor: a stroke may land after its tool was closed. */
  attach(): void {
    if (!this.#isAttached) {
      this.#isAttached = true;
      this.#tracker.attach();
      this.#editor.onDispose(() => this.#tracker.dispose());
    }
  }

  get current(): SculptMask | null {
    return this.#editor.document.getSnapshot().sculptMask;
  }

  /** Lets go of a mask that names vertices the mesh no longer has. */
  check(mesh: MeshHandle): void {
    if (this.#live(mesh) === "stale") {
      this.#goStale(mesh);
    }
  }

  /** The operation with the masked vertices held where they are, and those beside them moved less. */
  protect(mesh: MeshHandle, op: RepairOp): RepairOp {
    const masked = this.#live(mesh);
    if (masked === null || masked === "stale" || !("radius" in op)) {
      return op;
    }
    return protectMaskedDab(op, masked.vertices, masked.positions, masked.live);
  }

  /** Whether a remesh there would take masked vertices away: it knows of none to keep. */
  meets(mesh: MeshHandle, { center, radius }: RegionSphere): boolean {
    const masked = this.#live(mesh);
    return (
      masked !== null &&
      masked !== "stale" &&
      maskMeetsRemesh(masked.vertices, masked.positions, masked.indices, center, radius)
    );
  }

  /** Has `split` split triangles: it keeps every vertex, and those it puts between masked ones are masked too. */
  async split(mesh: MeshHandle, split: () => Promise<StretchReport>): Promise<void> {
    this.#tracker.beginSplit(mesh);
    let report: StretchReport;
    try {
      report = await split();
    } catch {
      // Nothing to split there, or the mesh is gone.
      this.#tracker.endSplit(mesh, false);
      return;
    }
    const hasSplit = report.splits > 0 || report.vertices.length > 0;
    const slots = hasSplit ? this.#slotsOf(mesh) : undefined;
    this.#tracker.endSplit(mesh, hasSplit, slots, report.vertices);
    this.#adopt(mesh, report.vertices, slots);
  }

  /** Has `remesh` replace triangles, where the mask is not (`meets`). */
  async remesh(mesh: MeshHandle, remesh: () => Promise<unknown>): Promise<void> {
    this.#tracker.noteTopologyMutation(mesh);
    try {
      await remesh();
    } catch {
      // Nothing to do there, or the mesh is gone: the stroke is there all the same.
    }
    this.#tracker.noteTopologyMutation(mesh);
  }

  /** Adds the vertices within `radius` of the centers once what was painted before is in, if still `isWanted`. */
  paint(mesh: MeshHandle, centers: readonly Vec3[], radius: number, isWanted: () => boolean): Promise<unknown> {
    const { document, store } = this.#editor;
    const add = () =>
      applyMaskPaintStep({
        mesh,
        centers,
        radius,
        verticesInSphere: (m, c, r) => store.verticesInSphere(m, c, r),
        views: (m) => store.scene.views(m),
        tracker: this.#tracker,
        isAlive: isWanted,
        getPrevMask: () => this.current,
        setMask: (next, wentStale) => (wentStale ? this.#replaceStale(next) : document.setSculptMask(next)),
      });
    this.#painted = this.#painted.then(add, add);
    return this.#painted;
  }

  /** Protects the rest of the mesh instead. */
  invert(): void {
    const mask = this.current;
    if (mask === null) {
      return;
    }
    const { mesh, vertices } = mask;
    try {
      const views = this.#editor.store.scene.views(mesh);
      const indices = views.indices();
      const slots = views.positions().length / 3;
      checkMask(mask, mesh, indices, slots);
      this.#editor.document.setSculptMask({ mesh, vertices: invertMaskIds(vertices, indices, slots), slots });
    } catch {
      this.#goStale(mesh);
    }
  }

  #live(mesh: MeshHandle) {
    return this.#tracker.liveSnapshot(mesh, this.current);
  }

  #goStale(mesh: MeshHandle): void {
    this.#tracker.invalidate(mesh);
    this.#replaceStale(null);
  }

  #replaceStale(next: SculptMask | null): void {
    inspect.sculpt.maskStale++;
    this.#editor.document.setSculptMask(next, WENT_STALE);
  }

  #slotsOf(mesh: MeshHandle): number | undefined {
    try {
      return this.#editor.store.scene.views(mesh).positions().length / 3;
    } catch {
      return undefined;
    }
  }

  #adopt(mesh: MeshHandle, splits: ArrayLike<number>, slots: number | undefined): void {
    const mask = this.current;
    if (mask === null || mask.mesh !== mesh || splits.length === 0) {
      return;
    }
    const masked = new Set(mask.vertices);
    const fresh = inheritedSplits((id) => masked.has(id), splits);
    if (fresh.length === 0) {
      return;
    }
    const vertices = unionMaskIds(mask.vertices, Uint32Array.from(fresh).sort());
    if (slots !== undefined) {
      this.#tracker.trustSplits(mesh, mask.vertices, vertices, slots);
    }
    const inherited = new Set([...(mask.inherited ?? []), ...fresh]);
    this.#editor.document.setSculptMask({ ...mask, vertices, inherited });
  }
}
