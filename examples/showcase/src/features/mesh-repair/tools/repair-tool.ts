// Repair: puts right what is wrong with the selected mesh, all of it at once or
// one kind of defect at a time, fills its holes or stitches them together,
// cleans up its surface, and wraps a closed envelope around several meshes.
import type { LoopId, MeshHandle, RepairOp, RepairReport } from "fast-mesh-wasm";
import { facesToChange, selectedFacesOf } from "../../../editor-core/document/selected-faces";
import type { Item } from "../../../editor-core/document/types";
import type { Editor } from "../../../editor-core/editor";
import { EditorTool } from "../../../editor-core/editor-tool";
import { planWrap, runDelaunayFlips, runDenoise, runWrap } from "../../../engine/workbench-ops";
import { describeReport, hullSources, plural, worldExtent } from "../../../shared/domain/repair-metrics";
import type { LengthUnit } from "../../../shared/ux/units";
import { autoRepairRequest, describeAutoRepair, healsIntersections } from "../ux/auto-repair";
import { beforeAndAfter } from "../ux/before-and-after";
import { joinMeshes } from "../ux/join";
import { buildSelectiveHealOps, DEFAULT_SELECTIVE_HEAL, type SelectiveHealCategory } from "../ux/mesh-healer";
import {
  AUTO_REPAIR_ANY_SIZE,
  DEFAULT_REPAIR_OPTIONS,
  type RepairOptions,
  voxelSizeField,
} from "../ux/repair-options";
import {
  continuityGrade,
  describeArcBridge,
  describeFillContinuity,
  describeJoin,
  type HoleTarget,
} from "../ux/repair-summary";
import {
  DEFAULT_DENOISE_ITERATIONS,
  DEFAULT_DENOISE_STRENGTH,
  DEFAULT_DIHEDRAL_LIMIT_DEG,
  DEFAULT_FEATURE_ANGLE_DEG,
  describeDelaunayFlips,
  describeDenoise,
  largestScale,
  type SurfaceReadout,
  surfaceReadouts,
} from "../ux/surface-cleanup";
import {
  DEFAULT_WRAP_SETTINGS,
  defaultWrapGap,
  describeWrap,
  describeWrapPlan,
  wrapMeshName,
  wrapOptions,
  type WrapSettings,
} from "../ux/wrap";

export interface RepairSettings extends RepairOptions {
  /** Whether an analysis looks for triangles that cross each other as well, which takes longer. */
  readonly checkSelfIntersections: boolean;
  readonly denoiseIterations: number;
  readonly denoiseStrength: number;
  readonly denoiseFeatureAngle: number;
  readonly delaunayDihedralLimit: number;
  /** The surface is cleaned up only where faces are selected. */
  readonly selectedOnly: boolean;
  /** The stages that Selective heal goes through. */
  readonly heal: Readonly<Record<SelectiveHealCategory, boolean>>;
  readonly wrap: Readonly<WrapSettings>;
}

/** What there is to see of the last command, besides its report. */
interface RepairFindings {
  /** How many defects of each kind there were, and are, if the command counted them. */
  readonly healerDelta: string | null;
  /** The surface before and after, if the command cleaned it up. */
  readonly surface: { readonly label: string; readonly rows: readonly SurfaceReadout[] } | null;
}

const NOTHING_FOUND: RepairFindings = { healerDelta: null, surface: null };

/** How the toolbar's repairs fill holes. */
const QUICK_FILL: RepairOp = { op: "fillHoles", fair: true, maxEdges: 1000 };

/** A hole's edge, of which a part is to be bridged. Without its vertices the analysis has yet to say where it is. */
type HoleEdge = Pick<HoleTarget, "loopIndex" | "vertices">;

export class RepairTool extends EditorTool<RepairSettings & RepairFindings> {
  readonly id = "repair";
  override readonly commands = {
    auto: this.command({
      label: "Auto repair",
      run: async ({ mesh }, settings) => {
        const { weldTolerance, checkSelfIntersections } = settings;
        const look = { weldTolerance, selfIntersection: checkSelfIntersections || healsIntersections(settings) };
        const done = await beforeAndAfter(this.scene, mesh, look, () =>
          this.editor.store.repair(mesh, autoRepairRequest(settings)),
        );
        const text = describeAutoRepair(settings, done, this.#unit);
        return { value: done.report, text, state: { healerDelta: done.delta } };
      },
    }),
    heal: this.command({
      label: "Selective heal",
      on: (settings) => (stagesOf(settings).length === 0 ? null : this.workItem),
      run: async ({ mesh }, settings) => {
        const { weldTolerance, checkSelfIntersections, heal } = settings;
        const stages = stagesOf(settings);
        const look = { weldTolerance, selfIntersection: checkSelfIntersections || heal.resolveSelfIntersections };
        const { report, delta } = await beforeAndAfter(this.scene, mesh, look, () =>
          this.editor.store.repair(mesh, stages),
        );
        const lines = stages.map(({ op }, k) => describeReport(op, report[k], this.#unit));
        const count = plural(stages.length, "stage");
        const text = `Selective heal (${count}, one undo step): ${delta}. ${lines.join("; ")}`;
        return { value: report, text, state: { healerDelta: delta } };
      },
    }),

    weld: this.#repair("Weld", ({ weldTolerance }) => ({ op: "weld", tolerance: weldTolerance })),
    removeDegenerate: this.#repair("Remove degenerate", () => ({ op: "removeDegenerate" })),
    orient: this.#repair("Orient", () => ({ op: "orient" })),
    removeSmallComponents: this.#repair("Remove small components", ({ minTriangles }) => ({
      op: "removeSmallComponents",
      minTriangles,
    })),
    fillHoles: this.#repair("Fill holes", ({ fair, maxEdges }) => ({
      op: "fillHoles",
      fair,
      maxEdges: maxEdges > 0 ? maxEdges : AUTO_REPAIR_ANY_SIZE,
    })),
    makeManifold: this.#repair("Make manifold", () => ({ op: "makeManifold" })),
    cleanupSlivers: this.#repair("Cleanup slivers", () => ({ op: "cleanupSlivers" })),
    resolveSelfIntersections: this.#repair("Resolve self-intersections", ({ healSiMode, siVoxelSize }) => ({
      op: "resolveSelfIntersections",
      mode: healSiMode,
      ...(healSiMode === "voxelHeal" ? voxelSizeField(siVoxelSize) : {}),
    })),

    quickHeal: this.#quickRepair("Auto Heal", [
      { op: "removeDegenerate" },
      { op: "orient" },
      { op: "makeManifold" },
      QUICK_FILL,
    ]),
    quickFillHoles: this.#quickRepair("Fill Holes", QUICK_FILL),
    quickOrient: this.#quickRepair("Fix Normals", { op: "orient" }),
    quickMakeManifold: this.#quickRepair("Make Manifold", { op: "makeManifold" }),

    /** Fills the hole of that index in the analysis, or all of them. */
    fillContinuity: this.command({
      label: "Fill continuity",
      on: (_, hole?: number) => {
        const item = this.workItem;
        return item && { item, hole };
      },
      labelFor: (_, { continuity }) => `Fill continuity (${continuityGrade(continuity)})`,
      run: async ({ item: { mesh }, hole }, { continuity, refinePatch, detectIslands, maxEdges }) => {
        const patch = { continuity, refinePatch, detectIslands };
        const bound = maxEdges > 0 ? { maxHoleVertices: maxEdges } : {};
        const done = await (hole === undefined
          ? this.scene.fillAllHolesContinuity(mesh, { ...patch, ...bound })
          : this.scene.fillHoleContinuity(mesh, hole, patch));
        this.editor.store.commitFrame();
        return { value: done, text: describeFillContinuity(continuity, done) };
      },
    }),
    /** Stitches two holes of the mesh together with a tube. */
    bridgeLoops: this.command({
      label: "Bridge loops",
      on: (_, a: LoopId, b: LoopId) => {
        const item = this.workItem;
        return item && { item, a, b };
      },
      run: ({ item, a, b }, { loopMax }) =>
        this.#ask(item.mesh, { op: "bridgeLoops", loops: [a, b], maxEdges: loopMax }),
    }),
    /** Bridges a part of the edge of one hole and a part of another's, or of its own. */
    bridgeArcs: this.command({
      label: "Bridge partial arcs",
      on: (_, { loopIndex: a, vertices: aroundA }: HoleEdge, { loopIndex: b, vertices: aroundB }: HoleEdge) => {
        const item = this.workItem;
        return item && aroundA && aroundB ? { item, a, aroundA, b, aroundB } : null;
      },
      run: async ({ item: { mesh }, a, aroundA, b, aroundB }, settings) => {
        const done = await this.scene.bridgePartialArcs(mesh, aroundA, aroundB, {
          loopAIndex: a,
          arcARange: [settings.arcAStart, settings.arcAEnd],
          loopBIndex: b,
          arcBRange: [settings.arcBStart, settings.arcBEnd],
          twistOffset: settings.partialTwist,
          subdivisions: settings.partialSubdiv,
        });
        this.editor.store.commitFrame();
        return { value: done, text: describeArcBridge(done) };
      },
    }),
    /** Copies `other` into the mesh, stitches a hole of each together, and removes `other`. */
    join: this.command({
      label: "Join",
      on: (_, other: MeshHandle, loopA: LoopId, loopB: LoopId) => {
        const item = this.workItem;
        const source = this.editor.document.itemOf(other);
        return item && source ? { item, source, loopA, loopB } : null;
      },
      changes: ({ item, source }) => [item, source],
      run: async ({ item, source, loopA, loopB }, { loopMax }) => {
        const { store } = this.editor;
        const holes = { loopA, loopB, maxEdges: loopMax };
        const done = await joinMeshes(store, this.editor, item.mesh, source, holes);
        const fate = store.isRestorable(source.mesh)
          ? "undo brings it back"
          : "for good: the join is too large for the undo memory";
        return { value: done, text: `${describeJoin(done)} — ${source.name} removed (${fate})` };
      },
    }),

    denoise: this.command({
      label: "Denoise",
      on: (settings) => this.#toCleanUp(settings),
      run: async (item, settings) => {
        const { store } = this.editor;
        const options = {
          iterations: settings.denoiseIterations,
          strength: settings.denoiseStrength,
          featureAngle: settings.denoiseFeatureAngle,
          ...this.#region(item, settings),
        };
        const done = await runDenoise({ store, mesh: item.mesh, options });
        const text = describeDenoise(done, this.#unit, largestScale(store.scene.placement(item.mesh)));
        return { value: done, text, state: { surface: { label: "Denoise", rows: surfaceReadouts(done) } } };
      },
    }),
    delaunayFlips: this.command({
      label: "Delaunay flips",
      on: (settings) => this.#toCleanUp(settings),
      run: async (item, settings) => {
        const options = { dihedralLimit: settings.delaunayDihedralLimit, ...this.#region(item, settings) };
        const done = await runDelaunayFlips({ store: this.editor.store, mesh: item.mesh, options });
        const surface = { label: "Delaunay flips", rows: surfaceReadouts(done) };
        return { value: done, text: describeDelaunayFlips(done), state: { surface } };
      },
    }),

    wrap: this.command({
      label: "Wrap",
      on: () => (this.wrapSources.length === 0 ? null : this.wrapSources),
      detail: ([first]) => first.name,
      changes: () => [],
      run: async (sources, { wrap }) => {
        const { store, document: app } = this.editor;
        const options = wrapOptions(wrap, defaultWrapGap(worldExtent(store.scene, sources)));
        const plan = await planWrap({ store, sources, options });
        if (!plan.fits) {
          throw new Error(describeWrapPlan(plan, this.#unit));
        }
        const made = await runWrap({ store, app, name: wrapMeshName(sources), sources, options });
        return { value: made, text: describeWrap({ ...made, name: made.item.name }) };
      },
    }),
  };

  constructor(editor: Editor) {
    super(editor, {
      ...DEFAULT_REPAIR_OPTIONS,
      checkSelfIntersections: false,
      denoiseIterations: DEFAULT_DENOISE_ITERATIONS,
      denoiseStrength: DEFAULT_DENOISE_STRENGTH,
      denoiseFeatureAngle: DEFAULT_FEATURE_ANGLE_DEG,
      delaunayDihedralLimit: DEFAULT_DIHEDRAL_LIMIT_DEG,
      selectedOnly: false,
      heal: DEFAULT_SELECTIVE_HEAL,
      wrap: DEFAULT_WRAP_SETTINGS,
      ...NOTHING_FOUND,
    });
    // The report and the counts are of the last step: gone when that is undone, or is the last no more.
    const { store } = editor;
    editor.onDispose(
      store.onHistory(({ type }) => {
        if (type !== "cancel") {
          this.clearReport();
        }
      }),
    );
  }

  set(change: Partial<RepairSettings>): void {
    this.patch(change);
  }

  setStage(stage: SelectiveHealCategory, isOn: boolean): void {
    this.patch({ heal: { ...this.getSnapshot().heal, [stage]: isOn } });
  }

  setWrap(change: Partial<WrapSettings>): void {
    this.patch({ wrap: { ...this.getSnapshot().wrap, ...change } });
  }

  /** The meshes that Wrap goes around: the shift-clicked ones, or else the selected one. */
  get wrapSources(): readonly Item[] {
    const { items, multi } = this.editor.document.getSnapshot();
    return hullSources(items, multi, this.workItem);
  }

  /** Only a mesh that is selected: the panel is about no other. */
  protected override get workItem(): Item | null {
    return this.editor.selectedItem;
  }

  override clearReport(): void {
    const { report, healerDelta, surface } = this.getSnapshot();
    if (report !== null || healerDelta !== null || surface !== null) {
      this.patch({ report: null, ...NOTHING_FOUND });
    }
  }

  get #unit(): LengthUnit {
    return this.editor.view.getSnapshot().units;
  }

  /** One repair of the engine, with what the settings say. */
  #repair(label: string, op: (settings: RepairSettings) => RepairOp) {
    return this.command({ label, run: ({ mesh }, settings) => this.#ask(mesh, op(settings)) });
  }

  /** A repair of the toolbar: it goes by no settings, and by the first mesh where none is selected. */
  #quickRepair(label: string, op: RepairOp | readonly RepairOp[]) {
    return this.command({
      label,
      on: () => super.workItem,
      run: async ({ mesh }) => ({ value: await this.editor.store.repair(mesh, op) }),
    });
  }

  async #ask(mesh: MeshHandle, op: RepairOp): Promise<{ value: RepairReport; text: string }> {
    const value = await this.editor.store.repair(mesh, op);
    return { value, text: describeReport(op.op, value, this.#unit) };
  }

  /** The mesh whose surface is to be cleaned up, if there is anything of it to clean up. */
  #toCleanUp({ selectedOnly }: RepairSettings): Item | null {
    const item = this.workItem;
    return selectedOnly && item !== null && selectedFacesOf(this.editor, item).length === 0 ? null : item;
  }

  #region(item: Item, { selectedOnly }: RepairSettings): { region?: Uint32Array } {
    return selectedOnly ? { region: facesToChange(this.editor, item) } : {};
  }
}

/** The stages that are ticked for Selective heal, in the order they go. */
const stagesOf = ({ heal, healSiMode, ...settings }: RepairSettings): RepairOp[] =>
  buildSelectiveHealOps(heal, { ...settings, selfIntersectionMode: healSiMode, anySize: AUTO_REPAIR_ANY_SIZE });
