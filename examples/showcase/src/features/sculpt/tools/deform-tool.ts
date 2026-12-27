// Free-form deformation (#193): bends a mesh by a cage around it (FFD), by
// points that are pulled while others hold still (ARAP), by a force at a point
// (Kelvinlet), or as cloth (XPBD). The panel's buttons do it by numbers, the
// sub-tools by a drag in the viewport; both by the same settings, and by what is
// set up on the mesh. What is protected stays where it is. Each is one transaction.
import type { FreeformProtection, FreeformReport, MeshHandle, Vec3 } from "fast-mesh-wasm";
import type { PointerRay, PointerSample, Transaction } from "fast-mesh-wasm/editor";
import type { Item } from "../../../editor-core/document/types";
import type { Drag } from "../../../editor-core/drag-input";
import type { Editor } from "../../../editor-core/editor";
import { LiveValue } from "../../../editor-core/live-value";
import { EditorTool, type ToolReport } from "../../../editor-core/editor-tool";
import { liveVertices } from "../../../engine/ops/live-triangles";
import { plural } from "../../../shared/domain/repair-metrics";
import { localCenter } from "../../../shared/ux/mesh-center";
import { protectionOf } from "../ux/deform-protection";
import { type DeformRig, NO_RIG, withAnchors, withHandle } from "../ux/deform-rig";
import { DEFAULT_DEFORM, type DeformMethod, type DeformSettings } from "../ux/deform-settings";
import {
  anchorPins,
  arapOptions,
  bottomBandAnchors,
  buildKelvinletLoad,
  formatError,
  formatFreeformReport,
  handleTargetFromDelta,
  kelvinletOptions,
} from "../ux/deform-solve";
import { controlPointIn, moveFfdControlPoint, resetLatticeOffsets, type Vec3Tuple } from "../ux/ffd-lattice";
import { pointerPull } from "../ux/pointer-pull";
import { CageTool } from "./cage-tool";
import { PinTool } from "./pin-tool";
import { ArapHandleTool, KelvinletDragTool } from "./surface-pull-tools";

export interface DeformState extends DeformSettings {
  /** By mesh; `rigOf` gives an empty one for a mesh that has none. */
  readonly rigs: ReadonlyMap<MeshHandle, DeformRig>;
}

/** What there is to see while something is dragged. */
export interface DeformView {
  readonly mesh: MeshHandle;
  readonly rig: DeformRig;
  /** Where a Kelvinlet pulls, in the mesh's own coordinates. */
  readonly pull?: { readonly from: Vec3Tuple; readonly to: Vec3Tuple };
}

type Solved = FreeformReport | Promise<FreeformReport>;

/** What the pointer took hold of. */
export interface DeformGrip {
  /** The name of the transaction. */
  readonly label: string;
  readonly item: Item;
  /** With which ray, at which point of the world. */
  readonly ray: PointerRay;
  readonly at: Readonly<Vec3>;
  /** What a pull by so much looks like, in the mesh's own coordinates. Its rig is there to stay once it is let go. */
  show(by: Vec3Tuple): Omit<DeformView, "mesh">;
  /** Has the engine do it, once it is let go. */
  solve(by: Vec3Tuple, protect: FreeformProtection | undefined): Solved;
}

/** A pull by less than this is a click. */
const STILL = 1e-6;

export class DeformTool extends EditorTool<DeformState> {
  readonly id = "deform";
  readonly cage = new CageTool(this);
  override readonly subTools = [
    this.cage,
    new PinTool(this, "arapPin"),
    new ArapHandleTool(this),
    new KelvinletDragTool(this),
    new PinTool(this, "xpbdPin"),
  ];
  override readonly commands = {
    /** Puts a cage around the mesh, in place of the one it has. */
    buildLattice: this.command({
      label: "Build FFD Lattice",
      undoable: false,
      run: async ({ mesh }, { ffd: { dims, basis, padding } }) => {
        const lattice = await this.scene.deform.buildFfdLattice(mesh, dims, basis, padding);
        this.#setUp(mesh, { ...this.rigOf(mesh), lattice });
        return { text: `${lattice.dims.join("x")} ${lattice.basis}` };
      },
    }),
    applyFfd: this.#apply("FFD", (mesh, { ffd: { outsideMode } }, { lattice }, protect) => {
      if (lattice === null) {
        throw new Error("Build an FFD lattice before applying FFD.");
      }
      return this.scene.deform.applyFfd(mesh, { lattice, outsideMode, protect });
    }),
    applyArap: this.#apply("ARAP", (mesh, { arap }, rig, protect) =>
      this.scene.deform.applyArap(mesh, arapOptions(arap, rig, protect)),
    ),
    applyKelvinlet: this.#apply("Kelvinlet", (mesh, { kelvinlet }, _rig, protect) => {
      const load = buildKelvinletLoad(kelvinlet.kind, kelvinlet.force, kelvinlet.magnitude);
      return this.scene.deform.applyKelvinlet(mesh, kelvinletOptions(kelvinlet, kelvinlet.center, load, protect));
    }),
    applyXpbd: this.#apply("XPBD", (mesh, { xpbd }, { anchors, handles }, protect) => {
      const pins = anchorPins(this.scene.views(mesh).positions(), anchors);
      return this.scene.deform.applyXpbd(mesh, { ...xpbd, pins, handles, protect });
    }),
  };
  /** As the drag has it that is on; `null` for none. */
  readonly dragged = new LiveValue<DeformView | null>(null);

  constructor(editor: Editor) {
    super(editor, { ...DEFAULT_DEFORM, rigs: new Map() });
  }

  setMethod(method: DeformMethod): void {
    this.patch({ method });
  }

  set<K extends "ffd" | "arap" | "kelvinlet" | "xpbd" | "protection">(of: K, change: Partial<DeformSettings[K]>): void {
    this.patch({ [of]: { ...this.getSnapshot()[of], ...change } });
  }

  // ---- What is set up on a mesh ----

  rigOf(mesh: MeshHandle): DeformRig {
    return this.getSnapshot().rigs.get(mesh) ?? NO_RIG;
  }

  /** What there is to see on the mesh to work on; `null` without one. */
  view(): DeformView | null {
    const mesh = this.workItem?.mesh;
    return this.dragged.get() ?? (mesh === undefined ? null : { mesh, rig: this.rigOf(mesh) });
  }

  override forget(mesh: MeshHandle): void {
    if (this.getSnapshot().rigs.has(mesh)) {
      const rigs = new Map(this.getSnapshot().rigs);
      rigs.delete(mesh);
      this.patch({ rigs });
    }
  }

  /** Moves a control point of the cage by the panel's numbers; the mesh only follows with `applyFfd`. */
  moveControlPoint(): void {
    this.#change("Move Control Point", ({ lattice, ...rig }) => {
      if (lattice === null) {
        throw new Error("Build an FFD lattice first.");
      }
      const { point, step } = this.getSnapshot().ffd;
      const [i, j, k] = controlPointIn(lattice.dims, point);
      return {
        rig: { ...rig, lattice: moveFfdControlPoint(lattice, i, j, k, step) },
        text: `(${i}, ${j}, ${k}) by [${step.join(", ")}]`,
      };
    });
  }

  resetLattice(): void {
    this.#change("Reset Lattice", (rig) =>
      rig.lattice === null
        ? { rig }
        : { rig: { ...rig, lattice: resetLatticeOffsets(rig.lattice) }, text: "every control point is where it was" },
    );
  }

  toggleAnchor(mesh: MeshHandle, vertex: number): void {
    const rig = this.rigOf(mesh);
    const others = rig.anchors.filter((v) => v !== vertex);
    this.#setUp(mesh, withAnchors(rig, others.length < rig.anchors.length ? others : [...others, vertex]));
  }

  addAnchor(): void {
    const { anchor } = this.getSnapshot().arap;
    this.#change("Add Anchor", (rig) => ({
      rig: withAnchors(rig, rig.anchors.includes(anchor) ? rig.anchors : [...rig.anchors, anchor]),
    }));
  }

  /** Holds the lowest fifth of the mesh, in place of what was held before. */
  pinBase(): void {
    this.#change("Pin Base", (rig, mesh) => {
      const views = this.scene.views(mesh);
      const band = bottomBandAnchors(views.positions(), liveVertices(views.indices()));
      if (band === null) {
        return { rig };
      }
      const { pinned, topVertex } = band;
      if (pinned.includes(this.getSnapshot().arap.handle) && !pinned.includes(topVertex)) {
        this.set("arap", { handle: topVertex });
      }
      return { rig: withAnchors(rig, pinned), text: `${plural(pinned.length, "vertex", "vertices")} held still` };
    });
  }

  clearAnchors(): void {
    this.#change("Clear Anchors", (rig) => ({ rig: { ...rig, anchors: [] } }));
  }

  /** Has a vertex go somewhere by the panel's numbers. */
  addHandle(): void {
    this.#change("Add Handle", (rig, mesh) => {
      const { handle: vertex, step } = this.getSnapshot().arap;
      const target = handleTargetFromDelta(this.scene.views(mesh).positions(), vertex, step);
      return { rig: withHandle(rig, { vertex, target }) };
    });
  }

  clearHandles(): void {
    this.#change("Clear Handles", (rig) => ({ rig: { ...rig, handles: [] } }));
  }

  centerKelvinlet(): void {
    this.#change("Center", (rig, mesh) => {
      const [x, y, z] = localCenter(this.scene, mesh).map((c) => Number(c.toFixed(4)));
      this.set("kelvinlet", { center: [x, y, z] });
      return { rig };
    });
  }

  #setUp(mesh: MeshHandle, rig: DeformRig): void {
    if (rig !== this.rigOf(mesh)) {
      this.patch({ rigs: new Map(this.getSnapshot().rigs).set(mesh, rig) });
    }
  }

  /** What a button changes of what is set up on the mesh to work on, and what there is to say of that, or why not. */
  #change(
    label: string,
    change: (rig: DeformRig, mesh: MeshHandle) => { readonly rig: DeformRig; readonly text?: string },
  ): void {
    const mesh = this.workItem?.mesh;
    if (mesh === undefined) {
      return;
    }
    let report: ToolReport | null;
    try {
      const { rig, text } = change(this.rigOf(mesh), mesh);
      this.#setUp(mesh, rig);
      report = text === undefined ? null : { label, text, error: false, mesh };
    } catch (err) {
      report = { label, text: formatError(err), error: true, mesh };
    }
    this.patch({ report });
  }

  // ---- Deforming ----

  /** The command of a method: by the panel's numbers, and by what is set up on the mesh. */
  #apply(
    method: string,
    solve: (
      mesh: MeshHandle,
      settings: DeformSettings,
      rig: DeformRig,
      protect: FreeformProtection | undefined,
    ) => Solved,
  ) {
    return this.command({
      label: `Apply ${method}`,
      run: async ({ mesh }, state) => {
        const rig = state.rigs.get(mesh) ?? NO_RIG;
        return { text: await this.#solve(mesh, state, (protect) => solve(mesh, state, rig, protect)) };
      },
    });
  }

  /** A drag in the viewport; `null` while a command runs or on a locked mesh: the camera keeps the pointer. */
  drag({ label, item: { mesh, name }, ray, at, show, solve }: DeformGrip): Drag | null {
    const camera = this.editor.scene.camera.pose();
    if (camera === null) {
      return null;
    }
    const pulled = pointerPull(this.scene.matrix4(mesh), at, camera.direction, ray);
    const transaction = this.editor.transactions.begin({ label, detail: name, changes: [mesh], signal: this.life });
    if (transaction === null) {
      return null;
    }
    let by: Vec3Tuple = [0, 0, 0];
    this.dragged.set({ mesh, ...show(by) });
    const move = (sample: PointerSample) => {
      const now = sample.ray?.() ?? null;
      by = (now === null ? null : pulled(now)) ?? by;
      this.dragged.set({ mesh, ...show(by) });
    };
    return {
      move,
      drop: (sample) => {
        move(sample);
        this.dragged.set(null);
        const before = this.rigOf(mesh);
        const { rig } = show(by);
        this.#setUp(mesh, rig);
        if (Math.hypot(...by) <= STILL) {
          void transaction.commit();
          return;
        }
        transaction.onEnd((outcome) => {
          // Not over what was set up since.
          if (outcome === "cancelled" && this.rigOf(mesh) === rig) {
            this.#setUp(mesh, before);
          }
        });
        void transaction.commit(this.#land(transaction, mesh, solve, by));
      },
      cancel: () => {
        this.dragged.set(null);
        transaction.cancel();
      },
    };
  }

  /** Deforms the mesh as it was dragged, once the transaction is open. */
  async #land(transaction: Transaction, mesh: MeshHandle, solve: DeformGrip["solve"], by: Vec3Tuple): Promise<void> {
    const { label } = transaction;
    const say = (text: string, error: boolean) => this.patch({ report: { label, text, error, mesh } });
    try {
      await transaction.ready;
      if (!transaction.signal.aborted) {
        say(await this.#solve(mesh, this.getSnapshot(), (protect) => solve(by, protect)), false);
      }
    } catch (err) {
      say(formatError(err), true);
      throw err;
    }
  }

  /** The engine moves the vertices of the mesh, all but the protected ones. Says what came of it. */
  async #solve(
    mesh: MeshHandle,
    { protection: { mask, pinBox } }: DeformSettings,
    solve: (protect: FreeformProtection | undefined) => Solved,
  ): Promise<string> {
    const { sculptMask } = this.editor.document.getSnapshot();
    const masked = mask && sculptMask?.mesh === mesh ? sculptMask.vertices : [];
    const report = await solve(protectionOf(this.scene.views(mesh), masked, pinBox.on ? pinBox : null));
    this.editor.store.commitFrame();
    return formatFreeformReport(report);
  }
}
