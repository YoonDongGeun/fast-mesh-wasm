// Free-form deformation (#193): bends a mesh by a cage around it (FFD), by
// points that are pulled while others hold still (ARAP), by a force at a point
// (Kelvinlet), or as cloth (XPBD). The panel's buttons do it by numbers, the
// sub-tools by a drag in the viewport; both by the same settings, and by what is
// set up on the mesh. What is protected stays where it is. Each is one edit.
import type { FreeformProtection, FreeformReport, MeshHandle, Vec3 } from "fast-mesh-wasm";
import type { Edit, PointerRay, PointerSample } from "fast-mesh-wasm/editor";
import type { Item } from "../../../editor-core/document/types";
import type { Drag } from "../../../editor-core/drag-input";
import type { Editor } from "../../../editor-core/editor";
import { LiveValue } from "../../../editor-core/live-value";
import { ShowcaseTool } from "../../../editor-core/showcase-tool";
import { liveVertices } from "../../../engine/ops/live-triangles";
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
  /** How the last thing went. */
  readonly report: { readonly text: string; readonly error: boolean } | null;
}

/** What there is to see while something is dragged. */
export interface DeformView {
  readonly mesh: MeshHandle;
  readonly rig: DeformRig;
  /** Where a Kelvinlet pulls, in the mesh's own coordinates. */
  readonly pull?: { readonly from: Vec3Tuple; readonly to: Vec3Tuple };
}

type Solve = (protect: FreeformProtection | undefined) => FreeformReport | Promise<FreeformReport>;

/** What the pointer took hold of. */
export interface DeformGrip {
  /** The name of the edit. */
  readonly label: string;
  readonly item: Item;
  /** With which ray, at which point of the world. */
  readonly ray: PointerRay;
  readonly at: Readonly<Vec3>;
  /** What a pull by so much looks like, in the mesh's own coordinates. Its rig is there to stay once it is let go. */
  show(by: Vec3Tuple): Omit<DeformView, "mesh">;
  /** Has the engine do it, once it is let go. */
  solve(by: Vec3Tuple, protect: FreeformProtection | undefined): ReturnType<Solve>;
}

/** A pull by less than this is a click. */
const STILL = 1e-6;

const METHOD_NAMES: Record<DeformMethod, string> = { ffd: "FFD", arap: "ARAP", kelvinlet: "Kelvinlet", xpbd: "XPBD" };

export class DeformTool extends ShowcaseTool<DeformState> {
  readonly id = "deform";
  readonly cage = new CageTool(this);
  override readonly subTools = [
    this.cage,
    new PinTool(this, "arapPin"),
    new ArapHandleTool(this),
    new KelvinletDragTool(this),
    new PinTool(this, "xpbdPin"),
  ];
  /** As the drag has it that is on; `null` for none. */
  readonly dragged = new LiveValue<DeformView | null>(null);

  constructor(editor: Editor) {
    super(editor, { ...DEFAULT_DEFORM, rigs: new Map(), report: null });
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

  buildLattice(): Promise<void> {
    const run = async (mesh: MeshHandle) => {
      const { dims, basis, padding } = this.getSnapshot().ffd;
      const lattice = await this.scene.deform.buildFfdLattice(mesh, dims, basis, padding);
      this.#setUp(mesh, { ...this.rigOf(mesh), lattice });
      this.#say(`Built ${lattice.dims.join("x")} ${lattice.basis} FFD lattice.`);
    };
    return this.#run("Build FFD Lattice", run, false);
  }

  /** Moves a control point of the cage by the panel's numbers; the mesh only follows with {@link apply}. */
  moveControlPoint(): void {
    this.#change((rig) => {
      if (rig.lattice === null) {
        throw new Error("Build an FFD lattice first.");
      }
      const { point, step } = this.getSnapshot().ffd;
      const [i, j, k] = controlPointIn(rig.lattice.dims, point);
      this.#say(`Moved FFD control point (${i}, ${j}, ${k}) by [${step.join(", ")}].`);
      return { ...rig, lattice: moveFfdControlPoint(rig.lattice, i, j, k, step) };
    });
  }

  resetLattice(): void {
    this.#change((rig) => {
      if (rig.lattice === null) {
        return rig;
      }
      this.#say("Reset FFD control point offsets to zero.");
      return { ...rig, lattice: resetLatticeOffsets(rig.lattice) };
    });
  }

  toggleAnchor(mesh: MeshHandle, vertex: number): void {
    const rig = this.rigOf(mesh);
    const others = rig.anchors.filter((v) => v !== vertex);
    this.#setUp(mesh, withAnchors(rig, others.length < rig.anchors.length ? others : [...others, vertex]));
  }

  addAnchor(): void {
    const { anchor } = this.getSnapshot().arap;
    this.#change((rig) => withAnchors(rig, rig.anchors.includes(anchor) ? rig.anchors : [...rig.anchors, anchor]));
  }

  /** Holds the lowest fifth of the mesh, in place of what was held before. */
  pinBase(): void {
    this.#change((rig, mesh) => {
      const views = this.scene.views(mesh);
      const band = bottomBandAnchors(views.positions(), liveVertices(views.indices()));
      if (band === null) {
        return rig;
      }
      const { pinned, topVertex } = band;
      if (pinned.includes(this.getSnapshot().arap.handle) && !pinned.includes(topVertex)) {
        this.set("arap", { handle: topVertex });
      }
      this.#say(`Pinned ${pinned.length} bottom-band vertices as anchors.`);
      return withAnchors(rig, pinned);
    });
  }

  clearAnchors(): void {
    this.#change((rig) => ({ ...rig, anchors: [] }));
  }

  /** Has a vertex go somewhere by the panel's numbers. */
  addHandle(): void {
    this.#change((rig, mesh) => {
      const { handle: vertex, step } = this.getSnapshot().arap;
      const target = handleTargetFromDelta(this.scene.views(mesh).positions(), vertex, step);
      return withHandle(rig, { vertex, target });
    });
  }

  clearHandles(): void {
    this.#change((rig) => ({ ...rig, handles: [] }));
  }

  centerKelvinlet(): void {
    this.#change((rig, mesh) => {
      const [x, y, z] = localCenter(this.scene, mesh).map((c) => Number(c.toFixed(4)));
      this.set("kelvinlet", { center: [x, y, z] });
      return rig;
    });
  }

  // ---- Deforming ----

  /** Deforms the mesh to work on by the numbers of a method and what is set up on it. */
  apply(method: DeformMethod): Promise<void> {
    const name = METHOD_NAMES[method];
    return this.#run(`Apply ${name}`, (mesh) =>
      this.#solve(name, mesh, (protect) => this.#byNumbers(method, mesh, protect)),
    );
  }

  /** A drag in the viewport; `null` while a command runs or on a locked mesh: the camera keeps the pointer. */
  drag({ label, item: { mesh, name }, ray, at, show, solve }: DeformGrip): Drag | null {
    const camera = this.editor.scene.camera.pose();
    if (camera === null) {
      return null;
    }
    const pulled = pointerPull(this.scene.matrix4(mesh), at, camera.direction, ray);
    const edit = this.editor.edits.begin({ label, detail: name, changes: [mesh], signal: this.life });
    if (edit === null) {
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
          void edit.commit();
          return;
        }
        edit.onEnd((outcome) => {
          // Not over what was set up since.
          if (outcome === "cancelled" && this.rigOf(mesh) === rig) {
            this.#setUp(mesh, before);
          }
        });
        void edit.commit(this.#land(edit, mesh, (protect) => solve(by, protect)));
      },
      cancel: () => {
        this.dragged.set(null);
        edit.cancel();
      },
    };
  }

  async #land(edit: Edit, mesh: MeshHandle, solve: Solve): Promise<void> {
    try {
      await edit.ready;
      if (!edit.signal.aborted) {
        await this.#solve(edit.label, mesh, solve);
      }
    } catch (err) {
      this.#say(`${edit.label} failed: ${formatError(err)}`, true);
      throw err;
    }
  }

  /** The engine moves the vertices of `mesh`, all but the protected ones; the report says what came of it. */
  async #solve(name: string, mesh: MeshHandle, solve: Solve): Promise<void> {
    const report = await solve(this.#protection(mesh));
    this.editor.store.commitFrame();
    this.#say(formatFreeformReport(name, report));
  }

  #byNumbers(method: DeformMethod, mesh: MeshHandle, protect: FreeformProtection | undefined): ReturnType<Solve> {
    const { deform } = this.scene;
    const { ffd, arap, kelvinlet, xpbd } = this.getSnapshot();
    const { lattice, anchors, handles } = this.rigOf(mesh);
    switch (method) {
      case "ffd":
        if (lattice === null) {
          throw new Error("Build an FFD lattice before applying FFD.");
        }
        return deform.applyFfd(mesh, { lattice, outsideMode: ffd.outsideMode, protect });
      case "arap":
        return deform.applyArap(mesh, arapOptions(arap, { anchors, handles }, protect));
      case "kelvinlet": {
        const load = buildKelvinletLoad(kelvinlet.kind, kelvinlet.force, kelvinlet.magnitude);
        return deform.applyKelvinlet(mesh, kelvinletOptions(kelvinlet, kelvinlet.center, load, protect));
      }
      case "xpbd": {
        const pins = anchorPins(this.scene.views(mesh).positions(), anchors);
        return deform.applyXpbd(mesh, { ...xpbd, pins, handles, protect });
      }
    }
  }

  #protection(mesh: MeshHandle): FreeformProtection | undefined {
    const { mask, pinBox } = this.getSnapshot().protection;
    const { sculptMask } = this.editor.document.getSnapshot();
    const masked = mask && sculptMask?.mesh === mesh ? sculptMask.vertices : [];
    return protectionOf(this.scene.views(mesh), masked, pinBox.on ? pinBox : null);
  }

  // ---- What they have in common ----

  /** A command on the mesh to work on. */
  async #run(label: string, run: (mesh: MeshHandle) => Promise<void>, recordHistory = true): Promise<void> {
    const item = this.workItem;
    if (item === null) {
      this.#say("Load or select a mesh before running deformation.", true);
      return;
    }
    const onError = (err: unknown) => this.#say(`${label} failed: ${formatError(err)}`, true);
    const step = { label, detail: item.name, recordHistory, onError };
    await this.editor.runner.run({ ...step, changes: [item.mesh] }, () => run(item.mesh));
  }

  /** Changes what is set up on the mesh to work on, or says why not. */
  #change(change: (rig: DeformRig, mesh: MeshHandle) => DeformRig): void {
    const mesh = this.workItem?.mesh;
    this.patch({ report: null });
    try {
      if (mesh === undefined) {
        throw new Error("Load or select a mesh first.");
      }
      this.#setUp(mesh, change(this.rigOf(mesh), mesh));
    } catch (err) {
      this.#say(formatError(err), true);
    }
  }

  #setUp(mesh: MeshHandle, rig: DeformRig): void {
    if (rig !== this.rigOf(mesh)) {
      this.patch({ rigs: new Map(this.getSnapshot().rigs).set(mesh, rig) });
    }
  }

  #say(text: string, error = false): void {
    this.patch({ report: { text, error } });
  }
}
