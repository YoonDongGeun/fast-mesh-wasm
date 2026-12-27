// One stroke: the transaction from the press to the release, and what the engine is
// asked for in it, in order. First what the brush starts from, then the dabs
// with the masked vertices held still, and between and after them the splitting
// and evening out of the triangles that the dabs have stretched.
import type {
  DyntopoOptions,
  MeshHandle,
  RepairOp,
  Scene,
  SculptBrushOp,
  StretchReport,
  Vec3,
  VertexProtection,
} from "fast-mesh-wasm";
import type { Transaction } from "fast-mesh-wasm/editor";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { inspect } from "../../../editor-core/state/readouts";
import type { LiveMask } from "../ux/live-mask";
import {
  buildDyntopoOptions,
  liveMaxSplits,
  liveRemeshDue,
  type RegionSphere,
  remeshTooBig,
  strokeRegionSpheres,
  symmetricRemeshOps,
} from "../ux/sculpt-remesh";
import { MESH_MODE_NAMES, meshModeOf, type SculptSettings } from "../ux/sculpt-settings";
import { type StrokeBrush, SculptStroke } from "../ux/sculpt-stroke";

/**
 * What a stroke goes by. It asks anew each time, so that a slider that is moved
 * during a stroke works on; only what it does to the triangles is settled at the press.
 */
export interface StrokeTool {
  readonly editor: Editor;
  /** Aborted once the tool is left. */
  readonly life: AbortSignal;
  readonly mask: LiveMask;
  getSnapshot(): SculptSettings;
  radiusOn(mesh: MeshHandle): number;
  /** How long the edges of a mesh are to be when a stroke is evened out; `undefined` leaves it to the engine. */
  edgeLength(mesh: MeshHandle): number | undefined;
}

/** What the brush of a stroke has to say about all of it. */
export interface StrokeKind {
  /** Its name in the history. */
  readonly label: string;
  /** Its dabs go by the surface as it was at the press. */
  readonly needsStart: boolean;
}

type DabReport = { readonly moved?: number; readonly removedVertices?: Uint32Array };

/** The rounds that the evening-out goes at the most. */
const EVEN_OUT_ROUNDS = 4;

/** As many costs as the readouts keep. */
const COSTS_KEPT = 4096;

function keepCost(costs: number[], ms: number): void {
  if (costs.length < COSTS_KEPT) {
    costs.push(ms);
  }
}

export class StrokeSession {
  readonly #tool: StrokeTool;
  readonly #transaction: Transaction;
  readonly #item: Item;
  /** What it does to the triangles, which its name in the history says as well. */
  readonly #mode: Pick<SculptSettings, "dyntopo" | "splitsLive" | "evensOut">;
  readonly #stroke: SculptStroke;
  readonly #over = new AbortController();
  /** Of a grab: where it took hold, and how far around that it has moved the surface. */
  #grip: { readonly from: Readonly<Vec3>; readonly reach: number } | null = null;
  #counted = 0;
  /** When the triangles were last split, and at which dab. */
  #splitAt = 0;
  #splitDabs = 0;
  #isSplitting = false;

  /** `null` while a command runs or another transaction is open. */
  static begin(tool: StrokeTool, item: Item, kind: StrokeKind): StrokeSession | null {
    const label = `Sculpt · ${kind.label} (${MESH_MODE_NAMES[meshModeOf(tool.getSnapshot())]})`;
    const { transactions } = tool.editor;
    const transaction = transactions.begin({ label, detail: item.name, changes: [item.mesh], signal: tool.life });
    return transaction === null ? null : new StrokeSession(tool, item, kind, transaction);
  }

  private constructor(tool: StrokeTool, item: Item, { needsStart }: StrokeKind, transaction: Transaction) {
    this.#tool = tool;
    this.#item = item;
    this.#transaction = transaction;
    const { dyntopo, dyntopoMode, dyntopoDetail, splitsLive, evensOut } = tool.getSnapshot();
    this.#mode = { dyntopo, splitsLive, evensOut };
    const options = dyntopo ? buildDyntopoOptions(dyntopoMode, dyntopoDetail, item.radius) : null;
    this.#stroke = new SculptStroke((ops) => this.#send(ops, options), { signal: transaction.signal });
    transaction.onEnd((outcome) => {
      // Its step was taken away: a cleared history, a restarted Worker.
      if (outcome === "cancelled") {
        this.end();
      }
    });
    const { ready } = transaction;
    if (ready === null) {
      this.#captureRestSizes();
    } else {
      // The former stroke lands: what this one paints meanwhile waits behind it.
      const capture = () => (transaction.signal.aborted ? undefined : this.#captureRestSizes());
      void this.#stroke.pass(() => ready.then(capture));
    }
    if (needsStart) {
      void this.#stroke.pass(() => this.#repair({ op: "captureStrokeState", onlyIfMissing: false }));
    }
  }

  /** Aborted once the stroke has ended, be it by the release or because its mesh or its transaction went away. */
  get signal(): AbortSignal {
    return this.#over.signal;
  }

  /** Goes on to `at`, with a dab every so often along the way. */
  dab(brush: StrokeBrush, at: Readonly<Vec3>): void {
    this.#tool.mask.check(this.#item.mesh);
    this.#stroke.dab(brush, at);
    this.#afterDabs();
  }

  /** Dabs again where it is, with `share` of the strength; `false` while the engine is busy with one. */
  dabOnSpot(brush: StrokeBrush, at: Readonly<Vec3>, share: number): boolean {
    const outcome = this.#stroke.dab(brush, at, true, share);
    this.#afterDabs();
    return outcome === "stamped";
  }

  /** The pointer has left the surface: the next dab starts over where it comes back. */
  lift(): void {
    this.#stroke.lift();
  }

  /** Takes hold of the surface around a point, for `pull`. */
  grip(from: Readonly<Vec3>, radius: number): void {
    this.#tool.mask.check(this.#item.mesh);
    this.#grip = { from, reach: radius };
  }

  /**
   * Moves what is held to `at`, in place of where it was moved before.
   * `reach` is how far around that the surface follows.
   */
  pull(op: RepairOp, at: Readonly<Vec3>, reach: number): void {
    if (this.#grip !== null) {
      this.#grip = { ...this.#grip, reach: Math.max(this.#grip.reach, reach) };
    }
    this.#stroke.move(() => this.#send([op], null), at);
    this.#afterDabs();
  }

  /** Ends it. What was asked for still lands, and then the transaction is one step in the history. */
  end(): void {
    if (this.signal.aborted) {
      return;
    }
    this.#over.abort();
    this.#countDabs();
    inspect.sculpt.strokes++;
    const { dyntopo, splitsLive, evensOut } = this.#mode;
    const region = this.#region();
    if (region !== null && !dyntopo) {
      // The last dabs since the triangles were split get their splits too.
      if (splitsLive) {
        void this.#split(region);
      }
      // Only after a dab that landed, or one that waits for the former stroke and lands before it.
      if (evensOut && (this.#stroke.landed || (this.#transaction.ready !== null && this.#stroke.dabs > 0))) {
        this.#evenOut(region);
      }
    }
    this.#stroke.end();
    // It lands from here on: undo and the next stroke wait for that.
    void this.#transaction.commit(this.#stroke.done);
  }

  // ---- What goes to the engine ----

  #repair(op: RepairOp | readonly RepairOp[]): Promise<unknown> {
    // The mesh may have been removed meanwhile: the dabs say so.
    return this.#tool.editor.store.repair(this.#item.mesh, op).catch(() => undefined);
  }

  /** The engine drops them when an edit outdates them: strokes share the shape to measure against until then. */
  #captureRestSizes(): void {
    if (this.#mode.splitsLive) {
      void this.#repair({ op: "captureRestSizes", onlyIfMissing: true });
    }
  }

  async #send(ops: readonly RepairOp[], dyntopo: DyntopoOptions | null): Promise<void> {
    const { mask } = this.#tool;
    const { mesh } = this.#item;
    const cost = inspect.sculpt.dabCost;
    const asked = performance.now();
    const held = ops.map((op) => mask.protect(mesh, op));
    const sent = performance.now();
    keepCost(cost.maskMs, sent - asked);
    let reports: readonly DabReport[];
    try {
      reports = await this.#dabs(held, dyntopo);
    } catch (err) {
      // The mesh went away, and the stroke with it.
      this.end();
      throw err;
    }
    keepCost(cost.landMs, performance.now() - sent);
    reports.forEach(({ moved }, k) => {
      if (moved === 0 && "protect" in held[k]) {
        inspect.sculpt.maskedDabs++;
        // It has stretched nothing that would have to be split.
        this.#splitDabs++;
      }
    });
    if (reports.some(({ removedVertices }) => (removedVertices?.length ?? 0) > 0)) {
      mask.check(mesh);
    }
  }

  async #dabs(ops: readonly RepairOp[], dyntopo: DyntopoOptions | null): Promise<readonly DabReport[]> {
    const { store } = this.#tool.editor;
    const { mesh } = this.#item;
    const scene = store.scene as Scene | WorkerScene;
    if (dyntopo !== null) {
      const reports: DabReport[] = [];
      for (const op of ops) {
        const { protect } = op as { protect?: VertexProtection };
        reports.push(await scene.dyntopoDab(mesh, op as SculptBrushOp, dyntopo, protect));
      }
      return reports;
    }
    // The sync `Scene` takes one dab per edit; the Worker's (which has a
    // `.status`) takes those of a frame as one list.
    const isOneByOne = !("status" in scene) || ops.length === 1;
    const reports = isOneByOne ? Promise.all(ops.map((op) => store.repair(mesh, op))) : store.repair(mesh, ops);
    return (await reports) as readonly DabReport[];
  }

  // ---- The triangles ----

  #countDabs(): void {
    inspect.sculpt.dabs += this.#stroke.dabs - this.#counted;
    this.#counted = this.#stroke.dabs;
  }

  /** Splits the triangles that the dabs have stretched so far, if it is time to. */
  #afterDabs(): void {
    this.#countDabs();
    const { dyntopo, splitsLive } = this.#mode;
    const { dabs } = this.#stroke;
    if (this.signal.aborted || dyntopo || !splitsLive) {
      return;
    }
    const now = performance.now();
    const region = this.#region();
    if (region === null || !liveRemeshDue(dabs - this.#splitDabs, now - this.#splitAt, this.#isSplitting)) {
      return;
    }
    this.#splitAt = now;
    this.#splitDabs = dabs;
    this.#isSplitting = true;
    void this.#split(region).then(() => {
      this.#isSplitting = false;
      this.#splitAt = performance.now();
    });
  }

  /** Where the stroke has been, with what a grab has moved around it; `null` before the first dab. */
  #region(): RegionSphere | null {
    const bounds = this.#stroke.bounds(this.#tool.radiusOn(this.#item.mesh));
    if (bounds === null || this.#grip === null) {
      return bounds;
    }
    const { from, reach } = this.#grip;
    const [x, y, z] = bounds.center;
    const pulled = Math.hypot(from[0] - x, from[1] - y, from[2] - z) + reach * 1.5;
    return { center: bounds.center, radius: Math.max(bounds.radius, pulled) };
  }

  #triangles(): number | null {
    try {
      return this.#tool.editor.store.scene.views(this.#item.mesh).indices().length / 3;
    } catch {
      return null;
    }
  }

  #split(region: RegionSphere): Promise<unknown> {
    inspect.sculpt.liveRemeshes++;
    const { editor, mask, getSnapshot } = this.#tool;
    const { mesh } = this.#item;
    // One operation for each: the mask follows them one by one.
    const passes = strokeRegionSpheres(region, getSnapshot().symmetry).map(({ center, radius }) =>
      this.#stroke.pass(() =>
        mask.split(mesh, () => {
          const maxSplits = liveMaxSplits(this.#triangles());
          const op: RepairOp = { op: "splitStretched", center, radius, maxSplits };
          return editor.store.repair(mesh, op) as Promise<StretchReport>;
        }),
      ),
    );
    return Promise.all(passes);
  }

  /** Remeshes all of the region, where the mask is not: on huge meshes it would hold up everything after it. */
  #evenOut(region: RegionSphere): void {
    const { editor, mask, getSnapshot } = this.#tool;
    const { mesh } = this.#item;
    const triangles = this.#triangles();
    if (triangles === null || remeshTooBig(triangles)) {
      return;
    }
    const isMasked = (lobe: RegionSphere) => mask.meets(mesh, lobe);
    const length = this.#tool.edgeLength(mesh);
    const ops = symmetricRemeshOps(region, getSnapshot().symmetry, isMasked, EVEN_OUT_ROUNDS, length);
    if (ops.length > 0) {
      inspect.sculpt.remeshes++;
      void this.#stroke.pass(() => mask.remesh(mesh, () => editor.store.repair(mesh, ops.length === 1 ? ops[0] : ops)));
    }
  }
}
