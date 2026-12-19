// Headless repair commands (`autoRepair`, `runOp`, `fillAllHoles`, `fillHole`,
// `bridgePartialArcs`, `denoise`, `delaunayFlips`, `wrap`) backed by `ExternalStore`
// and `CommandRunner`. Zero React, Three.js, DOM, or `features/` imports.
import type {
  AutoRepairPreset,
  AutoRepairReport,
  BridgeStats,
  DelaunayFlipReport,
  DenoiseReport,
  FillContinuity,
  FillContinuityStats,
  Indices,
  MeshHandle,
  RepairOp,
  RepairReport,
  Scene,
  SelfIntersectionMode,
  WrapOptions,
  WrapPlan,
} from "fast-mesh-wasm";
import type { CommandRunner } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import type { AppState, Item } from "../../app/state/app-state";
import { ExternalStore } from "../../app/state/external-store";
import { inspect } from "../../app/state/readouts";
import {
  planWrap,
  runDelaunayFlips,
  runDenoise,
  runWrap,
  type WrapRunResult,
} from "../../engine/workbench-ops";
import {
  formatHealerDelta,
  healerCountsOf,
} from "../../shared/domain/healer-metrics";
import {
  type AnalysisSummary,
  buildPresetAutoRepairRequest,
  formatPresetAutoRepairReport,
  hullSources,
  MAX_LISTED,
  plural,
  summarize,
  worldExtent,
} from "../../shared/domain/repair-metrics";
import {
  buildAutoRepairRequest,
  DEFAULT_REPAIR_OPTIONS,
  formatRepairOpReport,
  type RepairOptionsSnapshot,
  voxelSizeField,
} from "../../shared/domain/repair-options";
import { formatBytes } from "../../shared/ux/format";
import { formatLength, type LengthUnit } from "../../shared/ux/units";
import type { AsyncEditorCommand } from "./scene-commands";

/** Narrow structural host satisfied by `Editor` (avoids circular runtime/type imports). */
export interface RepairCommandHost {
  readonly store: SceneStore;
  readonly state: AppState;
  readonly runner: CommandRunner;
  readonly lifetime: AbortSignal;
  readonly selectedMesh: MeshHandle | null;
  readonly selectedItem: Item | null;
}

/** How wrap chooses voxel size: by voxels along the longest side, or directly. */
export type WrapSizing = "detail" | "voxel";

/** The last repair op's report line, for the mesh it ran on. */
export interface RepairReportLine {
  readonly mesh: MeshHandle;
  readonly line: string;
  readonly failed: boolean;
}

/** Before/after healer summary line for the mesh it ran on. */
export interface HealerDeltaLine {
  readonly mesh: MeshHandle;
  readonly text: string;
}

/** Snapshot exposed by `RepairCommands.state` (`ExternalStore`). */
export interface RepairCommandState extends RepairOptionsSnapshot {
  readonly report: RepairReportLine | null;
  readonly healerDelta: HealerDeltaLine | null;
  readonly denoiseIterations: number;
  readonly denoiseStrength: number;
  readonly denoiseFeatureAngle: number;
  readonly delaunayDihedralLimit: number;
  readonly wrapGap: number | null;
  readonly wrapSizing: WrapSizing;
  readonly wrapDetail: number;
  readonly wrapVoxelSize: number | null;
  readonly wrapProject: boolean;
}

export interface AutoRepairCommandOptions {
  readonly mesh?: MeshHandle;
  readonly preset?: AutoRepairPreset;
  readonly selfIntersectionMode?: SelfIntersectionMode | "auto";
  readonly weldTolerance?: number;
  readonly minTriangles?: number;
  readonly maxEdges?: number;
  readonly fair?: boolean;
  readonly voxelSize?: string | number;
  readonly checkSelfIntersections?: boolean;
}

export interface FillAllHolesCommandOptions {
  readonly mesh?: MeshHandle;
  readonly continuity?: FillContinuity;
  readonly refinePatch?: boolean;
  readonly detectIslands?: boolean;
  readonly maxHoleVertices?: number;
}

export interface FillHoleCommandOptions {
  readonly mesh?: MeshHandle;
  readonly loopIndex: number;
  readonly continuity?: FillContinuity;
  readonly refinePatch?: boolean;
  readonly detectIslands?: boolean;
}

export interface BridgePartialArcsCommandOptions {
  readonly mesh?: MeshHandle;
  readonly loopAVertices: Indices;
  readonly loopBVertices: Indices;
  readonly loopAIndex?: number;
  readonly arcARange?: readonly [number, number];
  readonly loopBIndex?: number;
  readonly arcBRange?: readonly [number, number];
  readonly twistOffset?: number;
  readonly subdivisions?: number;
}

export interface DenoiseCommandOptions {
  readonly mesh?: MeshHandle;
  readonly iterations?: number;
  readonly strength?: number;
  readonly featureAngle?: number;
  readonly region?: Uint32Array;
}

export interface DelaunayFlipsCommandOptions {
  readonly mesh?: MeshHandle;
  readonly dihedralLimit?: number;
  readonly region?: Uint32Array;
}

export interface WrapCommandOptions {
  readonly sources?: readonly MeshHandle[];
  readonly name?: string;
  readonly gap?: number | null;
  readonly sizing?: WrapSizing;
  readonly detail?: number;
  readonly voxelSize?: number | null;
  readonly project?: boolean;
  readonly maxVoxels?: number;
}

const DEFAULT_DENOISE_ITERATIONS = 5;
const DEFAULT_DENOISE_STRENGTH = 0.5;
const DEFAULT_DENOISE_FEATURE_ANGLE_DEG = 45;
const DEFAULT_DIHEDRAL_LIMIT_DEG = 10;
const DEFAULT_WRAP_DETAIL = 128;
const DEFAULT_GAP_SHARE = 0.02;

const REPAIR_OP_LABELS: Partial<Record<RepairOp["op"], string>> = {
  weld: "Weld",
  removeDegenerate: "Remove degenerate",
  orient: "Orient",
  removeSmallComponents: "Remove small components",
  fillHoles: "Fill holes",
  makeManifold: "Make manifold",
  cleanupSlivers: "Cleanup slivers",
  resolveSelfIntersections: "Resolve self-intersections",
  bridgeLoops: "Bridge loops",
  offset: "Offset",
  shell: "Shell",
  simplify: "Simplify",
  subdivide: "Subdivide",
  remeshSurface: "Surface remesh",
};

/** Initial state snapshot matching showcase repair, surface cleanup, and wrap defaults. */
export function createInitialRepairState(): RepairCommandState {
  return {
    ...DEFAULT_REPAIR_OPTIONS,
    report: null,
    healerDelta: null,
    denoiseIterations: DEFAULT_DENOISE_ITERATIONS,
    denoiseStrength: DEFAULT_DENOISE_STRENGTH,
    denoiseFeatureAngle: DEFAULT_DENOISE_FEATURE_ANGLE_DEG,
    delaunayDihedralLimit: DEFAULT_DIHEDRAL_LIMIT_DEG,
    wrapGap: null,
    wrapSizing: "detail",
    wrapDetail: DEFAULT_WRAP_DETAIL,
    wrapVoxelSize: null,
    wrapProject: true,
  };
}

class RepairStateStore extends ExternalStore<RepairCommandState> {
  update(patch: Partial<RepairCommandState>): void {
    this.patch(patch);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function continuityGrade(continuity: FillContinuity): string {
  return continuity === "flat" ? "G0" : continuity === "tangent" ? "G1" : "G2";
}

function beforeAfter(n: readonly [number, number], word: string, words = `${word}s`): string {
  return `${plural(n[0], word, words)} → ${n[1] === 0 ? "none" : plural(n[1], word, words)}`;
}

function describeAutoRepairSummary(before: AnalysisSummary, after: AnalysisSummary): string {
  const degenerate: [number, number] = [before.degenerate + before.duplicate, after.degenerate + after.duplicate];
  return [
    beforeAfter([before.holes.length, after.holes.length], "hole"),
    beforeAfter([before.components.length, after.components.length], "component"),
    beforeAfter(degenerate, "degenerate triangle"),
    beforeAfter([before.orientationConflicts, after.orientationConflicts], "orientation conflict"),
  ].join(", ");
}

function describeFillContinuity(modeLabel: string, stats: FillContinuityStats): string {
  if (stats.filledTriangles === 0) {
    return `Fill continuity (${modeLabel}): no matching holes filled`;
  }
  const islands = stats.islandLoopsMerged > 0 ? `, ${plural(stats.islandLoopsMerged, "island")} merged` : "";
  return `Fill continuity (${modeLabel}): +${plural(stats.filledTriangles, "triangle")}, +${plural(stats.filledVertices, "vertex", "vertices")}${islands}`;
}

function largestScale(scale: readonly [number, number, number] | undefined): number {
  return scale === undefined ? 1 : Math.max(scale[0], scale[1], scale[2]);
}

function surfaceReadoutText(before: { meanNormalDeviation: number; minAngle: number }, after: { meanNormalDeviation: number; minAngle: number }): string {
  return (
    `mean normal deviation ${before.meanNormalDeviation.toFixed(2)}° → ${after.meanNormalDeviation.toFixed(2)}°, ` +
    `minimum angle ${before.minAngle.toFixed(2)}° → ${after.minAngle.toFixed(2)}°`
  );
}

function describeDenoiseReport(r: DenoiseReport, unit: LengthUnit, scale: number): string {
  if (r.moved === 0) {
    return "Denoise: nothing to smooth";
  }
  const kept = r.reverted > 0 ? `, ${plural(r.reverted, "vertex", "vertices")} left in place` : "";
  return (
    `Denoise: moved ${plural(r.moved, "vertex", "vertices")} ` +
    `(max ${formatLength(r.maxDisplacement * scale, unit)})${kept}, ${surfaceReadoutText(r.before, r.after)}`
  );
}

function describeDelaunayFlipsReport(r: DelaunayFlipReport): string {
  if (r.flips === 0) {
    return "Delaunay flips: nothing to flip";
  }
  const stopped = r.converged ? "" : " (stopped at the pass limit)";
  return `Delaunay flips: ${plural(r.flips, "edge")} in ${plural(r.passes, "pass", "passes")}${stopped}, ${surfaceReadoutText(r.before, r.after)}`;
}

function defaultWrapGap(extent: number): number {
  return extent > 0 ? Number((extent * DEFAULT_GAP_SHARE).toPrecision(2)) : 0;
}

function wrapMeshName(sources: readonly Item[]): string {
  return sources.length === 1 ? `${sources[0].name} wrap` : `Wrap of ${sources.length} meshes`;
}

function describeWrapReport(name: string, r: Omit<WrapRunResult, "item">): string {
  const onto = r.projected > 0 ? `, ${r.projected.toLocaleString("en")} vertices on the input` : "";
  return (
    `${name}: ${r.vertices.toLocaleString("en")} vertices, ${r.triangles.toLocaleString("en")} triangles${onto} ` +
    `(grid ${r.plan.dims.join(" × ")}, ${formatBytes(r.plan.bytes)})`
  );
}

function formatVoxelCount(n: number): string {
  if (n < 1e4) return n.toLocaleString("en");
  if (n < 1e6) return `${(n / 1e3).toFixed(0)}k`;
  if (n < 1e9) return `${(n / 1e6).toFixed(1)}M`;
  return `${(n / 1e9).toFixed(1)}G`;
}

function isRepairOpNoOp(op: RepairOp["op"], report: RepairReport): boolean {
  switch (op) {
    case "weld": {
      const r = report as Extract<RepairReport, { mergedVertices: number; removedTriangles: number }>;
      return r.mergedVertices === 0 && r.removedTriangles === 0;
    }
    case "removeDegenerate": {
      const r = report as Extract<RepairReport, { removedVertices: number; removedTriangles: number }>;
      return r.removedTriangles === 0 && r.removedVertices === 0;
    }
    case "orient": {
      const r = report as Extract<RepairReport, { flippedTriangles: number }>;
      return r.flippedTriangles === 0;
    }
    case "removeSmallComponents": {
      const r = report as Extract<RepairReport, { removedComponents: number; removedTriangles: number; removedVertices: number }>;
      return r.removedComponents === 0 && r.removedTriangles === 0 && r.removedVertices === 0;
    }
    case "fillHoles": {
      const r = report as Extract<RepairReport, { filled: { trianglesAdded: number; verticesAdded: number }[] }>;
      return r.filled.length === 0 || r.filled.every((f) => f.trianglesAdded === 0 && f.verticesAdded === 0);
    }
    case "makeManifold": {
      const r = report as Extract<RepairReport, { removedDuplicateTriangles: number; prunedFinTriangles: number; splitNonManifoldEdges: number; splitPinchVertices: number; verticesAdded: number; removedVertices: number }>;
      return (
        r.removedDuplicateTriangles === 0 &&
        r.prunedFinTriangles === 0 &&
        r.splitNonManifoldEdges === 0 &&
        r.splitPinchVertices === 0 &&
        r.verticesAdded === 0 &&
        r.removedVertices === 0
      );
    }
    case "cleanupSlivers": {
      const r = report as Extract<RepairReport, { collapsedNeedles: number; flippedCaps: number; removedDegenerate: number; removedVertices: number }>;
      return r.collapsedNeedles === 0 && r.flippedCaps === 0 && r.removedDegenerate === 0 && r.removedVertices === 0;
    }
    case "resolveSelfIntersections": {
      const r = report as Extract<RepairReport, { removedTriangles: number; addedTriangles: number; uvsDropped: boolean }>;
      return r.removedTriangles === 0 && r.addedTriangles === 0 && !r.uvsDropped;
    }
    case "bridgeLoops": {
      const r = report as Extract<RepairReport, { trianglesAdded: number }>;
      return r.trianglesAdded === 0;
    }
    case "offset": {
      const r = report as Extract<RepairReport, { moved: number; degenerateRemoved: number; verticesRemoved: number; verticesAdded: number; trianglesAdded: number; trianglesRemoved: number; uvsDropped: boolean }>;
      return (
        r.moved === 0 &&
        r.degenerateRemoved === 0 &&
        r.verticesRemoved === 0 &&
        r.verticesAdded === 0 &&
        r.trianglesAdded === 0 &&
        r.trianglesRemoved === 0 &&
        !r.uvsDropped
      );
    }
    case "shell":
    case "subdivide": {
      const r = report as Extract<RepairReport, { verticesAdded: number; trianglesAdded: number }>;
      return r.verticesAdded === 0 && r.trianglesAdded === 0;
    }
    case "simplify": {
      const r = report as Extract<RepairReport, { collapsed: number; trianglesRemoved: number; verticesRemoved: number }>;
      return r.collapsed === 0 && r.trianglesRemoved === 0 && r.verticesRemoved === 0;
    }
    case "remeshSurface": {
      const r = report as Extract<RepairReport, { splits: number; collapses: number; flips: number; uvsDropped: boolean }>;
      return r.splits === 0 && r.collapses === 0 && r.flips === 0 && !r.uvsDropped;
    }
    case "remesh": {
      const r = report as Extract<RepairReport, { splits: number; collapses: number; flips: number }>;
      return r.splits === 0 && r.collapses === 0 && r.flips === 0;
    }
    case "splitStretched": {
      const r = report as Extract<RepairReport, { splits: number }>;
      return r.splits === 0;
    }
    case "inflate":
    case "smooth":
    case "relax":
    case "grab":
    case "flatten":
    case "crease":
    case "clay":
    case "twist": {
      const r = report as Extract<RepairReport, { moved: number }>;
      return r.moved === 0;
    }
    case "captureStrokeState":
    case "captureRestSizes":
      return true;
    default: {
      const _exhaustive: never = op;
      void _exhaustive;
      return false;
    }
  }
}

function isAutoRepairNoOp(report: AutoRepairReport): boolean {
  return Object.entries(report).every(
    ([op, r]) => r === undefined || isRepairOpNoOp(op as RepairOp["op"], r as RepairReport),
  );
}

/**
 * Headless repair command module owning repair/cleanup/wrap parameter state (`ExternalStore`),
 * report/healerDelta invalidation on undo/redo and mesh removal, `inspect.repair` sync,
 * and all repair `EditorCommand` actions.
 */
export class RepairCommands {
  readonly #host: RepairCommandHost;
  readonly #state: RepairStateStore;
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  readonly state: ExternalStore<RepairCommandState>;

  readonly autoRepair: AsyncEditorCommand<[options?: AutoRepairCommandOptions], AutoRepairReport | undefined>;
  readonly runOp: AsyncEditorCommand<[op: RepairOp, mesh?: MeshHandle], RepairReport | undefined>;
  readonly fillAllHoles: AsyncEditorCommand<[options?: FillAllHolesCommandOptions], FillContinuityStats | undefined>;
  readonly fillHole: AsyncEditorCommand<[options: FillHoleCommandOptions], FillContinuityStats | undefined>;
  readonly bridgePartialArcs: AsyncEditorCommand<[options: BridgePartialArcsCommandOptions], BridgeStats | undefined>;
  readonly denoise: AsyncEditorCommand<[options?: DenoiseCommandOptions], DenoiseReport | undefined>;
  readonly delaunayFlips: AsyncEditorCommand<[options?: DelaunayFlipsCommandOptions], DelaunayFlipReport | undefined>;
  readonly wrap: AsyncEditorCommand<[options?: WrapCommandOptions], WrapRunResult | undefined>;

  constructor(host: RepairCommandHost) {
    this.#host = host;
    this.#state = new RepairStateStore(createInitialRepairState());
    this.state = this.#state;

    if (!host.lifetime.aborted) {
      const onAbort = () => this.dispose();
      host.lifetime.addEventListener("abort", onAbort, { once: true });
      this.#cleanups.push(() => host.lifetime.removeEventListener("abort", onAbort));
      this.#cleanups.push(
        host.store.onHistory((event) => {
          if (event.type === "undo" || event.type === "redo") {
            this.clearReport();
          }
        }),
      );
      this.#cleanups.push(host.state.onItemRemoved((item) => this.#clearIfMesh(item.mesh)));
      this.#cleanups.push(host.store.subscribe(() => this.#clearIfRemoved()));
    }

    this.autoRepair = {
      id: "repair:auto",
      label: "Auto repair",
      canExecute: (options) => this.#resolveTarget(options?.mesh) !== null,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const preset = options?.preset ?? snap.preset;
        const siOverride = options?.selfIntersectionMode ?? snap.siOverride;
        const weldTolerance = options?.weldTolerance ?? snap.weldTolerance;
        const minTriangles = options?.minTriangles ?? snap.minTriangles;
        const maxEdges = options?.maxEdges ?? snap.maxEdges;
        const fair = options?.fair ?? snap.fair;
        const voxelSizeStr =
          options?.voxelSize === undefined
            ? snap.siVoxelSize
            : typeof options.voxelSize === "number"
              ? String(options.voxelSize)
              : options.voxelSize;
        const scene = this.#host.store.scene as Scene | WorkerScene;
        const settings = { weldTolerance, minTriangles, maxEdges, fair };

        return this.#run("repair:auto", "Auto repair", target, async (ctx) => {
          if (preset === "general" && siOverride === "auto") {
            const inspectSi = options?.checkSelfIntersections === true;
            const analyzeOpts = inspectSi
              ? { weldTolerance, maxListed: MAX_LISTED, selfIntersection: true }
              : { weldTolerance, maxListed: MAX_LISTED };
            const aBefore = await scene.analyze(target.mesh, analyzeOpts);
            const beforeExtra = healerCountsOf(scene, target.mesh, aBefore);
            const beforeSummary = summarize(aBefore);
            const request = buildAutoRepairRequest(settings);
            const report = await this.#host.store.repair(target.mesh, request);
            const aAfter = await scene.analyze(target.mesh, analyzeOpts);
            const afterExtra = healerCountsOf(scene, target.mesh, aAfter);
            const afterSummary = summarize(aAfter);
            const stageLines = Object.entries(report)
              .filter(([, r]) => r !== undefined)
              .map(([op, r]) => formatRepairOpReport(op as RepairOp["op"], r as RepairReport));
            const summaryLine = describeAutoRepairSummary(beforeSummary, afterSummary);
            const line = `Auto repair (one undo step): ${summaryLine}. ${stageLines.join("; ")}`;
            if (isAutoRepairNoOp(report)) {
              ctx.markNoOp();
            }
            return {
              value: report,
              reportMesh: target.mesh,
              line,
              healerDelta: {
                mesh: target.mesh,
                text: formatHealerDelta(beforeSummary, afterSummary, beforeExtra, afterExtra),
              },
            };
          }

          const inspectSi = Boolean(options?.checkSelfIntersections) || preset === "print3d" || siOverride !== "auto";
          const aBefore = await scene.analyze(target.mesh, {
            weldTolerance,
            maxListed: MAX_LISTED,
            selfIntersection: inspectSi,
          });
          const beforeExtra = healerCountsOf(scene, target.mesh, aBefore);
          const request = buildPresetAutoRepairRequest({
            preset,
            selfIntersectionMode: siOverride === "auto" ? undefined : siOverride,
            ...settings,
            ...voxelSizeField(voxelSizeStr),
          });
          const report = await this.#host.store.repair(target.mesh, request);
          const aAfter = await scene.analyze(target.mesh, {
            weldTolerance,
            maxListed: MAX_LISTED,
            selfIntersection: inspectSi,
          });
          const afterExtra = healerCountsOf(scene, target.mesh, aAfter);
          const beforeSummary = summarize(aBefore);
          const afterSummary = summarize(aAfter);
          const formatted = formatPresetAutoRepairReport(
            preset,
            report,
            beforeSummary,
            afterSummary,
            aBefore.selfIntersects,
            aAfter.selfIntersects,
            this.#units(),
          );
          if (isAutoRepairNoOp(report)) {
            ctx.markNoOp();
          }
          return {
            value: report,
            reportMesh: target.mesh,
            line: formatted.line,
            healerDelta: {
              mesh: target.mesh,
              text: formatHealerDelta(beforeSummary, afterSummary, beforeExtra, afterExtra),
            },
          };
        });
      },
    };

    this.runOp = {
      id: "repair:run-op",
      label: "Repair",
      canExecute: (_op, mesh) => this.#resolveTarget(mesh) !== null,
      execute: async (op, mesh) => {
        const target = this.#resolveTarget(mesh);
        if (target === null) {
          return undefined;
        }
        const label = REPAIR_OP_LABELS[op.op] ?? "Repair";
        return this.#run("repair:run-op", label, target, async (ctx) => {
          const report = (await this.#host.store.repair(target.mesh, op)) as RepairReport;
          if (isRepairOpNoOp(op.op, report)) {
            ctx.markNoOp();
          }
          return {
            value: report,
            reportMesh: target.mesh,
            line: formatRepairOpReport(op.op, report, this.#units()),
          };
        });
      },
    };

    this.fillAllHoles = {
      id: "repair:fill-all-holes",
      label: "Fill all holes",
      canExecute: (options) => this.#resolveTarget(options?.mesh) !== null,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const continuity = options?.continuity ?? snap.continuity;
        const refinePatch = options?.refinePatch ?? snap.refinePatch;
        const detectIslands = options?.detectIslands ?? snap.detectIslands;
        const maxEdges = options?.maxHoleVertices ?? snap.maxEdges;
        const modeLabel = continuityGrade(continuity);
        const label = `Fill continuity (${modeLabel})`;

        return this.#run("repair:fill-all-holes", label, target, async (ctx) => {
          const fillAll = this.#host.store.scene.fillAllHolesContinuity;
          if (!fillAll) {
            throw new Error("Continuity hole filling is unavailable on the current scene.");
          }
          const stats = await fillAll.call(this.#host.store.scene, target.mesh, {
            continuity,
            refinePatch,
            detectIslands,
            ...(maxEdges > 0 ? { maxHoleVertices: maxEdges } : {}),
          });
          this.#host.store.commitFrame();
          if (stats.filledTriangles === 0 && stats.filledVertices === 0) {
            ctx.markNoOp();
          }
          return {
            value: stats,
            reportMesh: target.mesh,
            line: describeFillContinuity(modeLabel, stats),
          };
        });
      },
    };

    this.fillHole = {
      id: "repair:fill-hole",
      label: "Fill hole",
      canExecute: (options) =>
        this.#resolveTarget(options?.mesh) !== null && Number.isInteger(options.loopIndex) && options.loopIndex >= 0,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null || !Number.isInteger(options.loopIndex) || options.loopIndex < 0) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const continuity = options.continuity ?? snap.continuity;
        const refinePatch = options.refinePatch ?? snap.refinePatch;
        const detectIslands = options.detectIslands ?? snap.detectIslands;
        const modeLabel = continuityGrade(continuity);
        const label = `Fill continuity (${modeLabel})`;

        return this.#run("repair:fill-hole", label, target, async (ctx) => {
          const fillOne = this.#host.store.scene.fillHoleContinuity;
          if (!fillOne) {
            throw new Error("Continuity hole filling is unavailable on the current scene.");
          }
          const stats = await fillOne.call(this.#host.store.scene, target.mesh, options.loopIndex, {
            continuity,
            refinePatch,
            detectIslands,
          });
          this.#host.store.commitFrame();
          if (stats.filledTriangles === 0 && stats.filledVertices === 0) {
            ctx.markNoOp();
          }
          return {
            value: stats,
            reportMesh: target.mesh,
            line: describeFillContinuity(modeLabel, stats),
          };
        });
      },
    };

    this.bridgePartialArcs = {
      id: "repair:bridge-partial-arcs",
      label: "Bridge partial arcs",
      canExecute: (options) =>
        this.#resolveTarget(options?.mesh) !== null &&
        options.loopAVertices.length > 0 &&
        options.loopBVertices.length > 0,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null || options.loopAVertices.length === 0 || options.loopBVertices.length === 0) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        return this.#run("repair:bridge-partial-arcs", "Bridge partial arcs", target, async (ctx) => {
          const bridge = this.#host.store.scene.bridgePartialArcs;
          if (!bridge) {
            throw new Error("Partial arc bridging is unavailable on the current scene.");
          }
          const stats = await bridge.call(
            this.#host.store.scene,
            target.mesh,
            options.loopAVertices,
            options.loopBVertices,
            {
              ...(options.loopAIndex !== undefined ? { loopAIndex: options.loopAIndex } : {}),
              arcARange: options.arcARange ?? [snap.arcAStart, snap.arcAEnd],
              ...(options.loopBIndex !== undefined ? { loopBIndex: options.loopBIndex } : {}),
              arcBRange: options.arcBRange ?? [snap.arcBStart, snap.arcBEnd],
              twistOffset: options.twistOffset ?? snap.partialTwist,
              subdivisions: options.subdivisions ?? snap.partialSubdiv,
            },
          );
          this.#host.store.commitFrame();
          if (stats.trianglesAdded === 0 && stats.verticesAdded === 0) {
            ctx.markNoOp();
          }
          return {
            value: stats,
            reportMesh: target.mesh,
            line: `Arc bridge: +${plural(stats.trianglesAdded, "triangle")}, +${plural(stats.verticesAdded, "vertex", "vertices")} (arcs ${stats.arcAVertices}x${stats.arcBVertices}, ${plural(stats.resultingLoops, "loop")} left)`,
          };
        });
      },
    };

    this.denoise = {
      id: "repair:denoise",
      label: "Denoise",
      canExecute: (options) => this.#resolveTarget(options?.mesh) !== null,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const iterations = options?.iterations ?? snap.denoiseIterations;
        const strength = options?.strength ?? snap.denoiseStrength;
        const featureAngle = options?.featureAngle ?? snap.denoiseFeatureAngle;
        return this.#run("repair:denoise", "Denoise", target, async (ctx) => {
          const report = await runDenoise({
            store: this.#host.store,
            mesh: target.mesh,
            options: {
              iterations,
              strength,
              featureAngle,
              ...(options?.region !== undefined ? { region: options.region } : {}),
            },
          });
          if (report.moved === 0) {
            ctx.markNoOp();
          }
          const scale = largestScale(this.#host.store.scene.placement(target.mesh).scale);
          return {
            value: report,
            reportMesh: target.mesh,
            line: describeDenoiseReport(report, this.#units(), scale),
          };
        });
      },
    };

    this.delaunayFlips = {
      id: "repair:delaunay-flips",
      label: "Delaunay flips",
      canExecute: (options) => this.#resolveTarget(options?.mesh) !== null,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const dihedralLimit = options?.dihedralLimit ?? snap.delaunayDihedralLimit;
        return this.#run("repair:delaunay-flips", "Delaunay flips", target, async (ctx) => {
          const report = await runDelaunayFlips({
            store: this.#host.store,
            mesh: target.mesh,
            options: {
              dihedralLimit,
              ...(options?.region !== undefined ? { region: options.region } : {}),
            },
          });
          if (report.flips === 0) {
            ctx.markNoOp();
          }
          return {
            value: report,
            reportMesh: target.mesh,
            line: describeDelaunayFlipsReport(report),
          };
        });
      },
    };

    this.wrap = {
      id: "repair:wrap",
      label: "Wrap",
      // Non-destructive: creates a new mesh from world shapes without mutating sources.
      canExecute: (options) => this.#resolveWrapSources(options?.sources) !== null,
      execute: async (options) => {
        const sources = this.#resolveWrapSources(options?.sources);
        if (sources === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const name = options?.name ?? wrapMeshName(sources);
        const sizing = options?.sizing ?? snap.wrapSizing;
        const voxelSize = options?.voxelSize !== undefined ? options.voxelSize : snap.wrapVoxelSize;
        const detail = options?.detail ?? snap.wrapDetail;
        const project = options?.project ?? snap.wrapProject;
        const gapInput = options?.gap !== undefined ? options.gap : snap.wrapGap;

        return this.#run("repair:wrap", "Wrap", sources[0], async () => {
          const gap = Math.max(0, gapInput ?? defaultWrapGap(worldExtent(this.#host.store.scene, sources)));
          const wrapOptions: WrapOptions = { gap, project };
          if (sizing === "voxel" && voxelSize !== null && voxelSize > 0) {
            wrapOptions.voxelSize = voxelSize;
          } else {
            wrapOptions.detail = detail;
          }
          if (options?.maxVoxels !== undefined) {
            wrapOptions.maxVoxels = options.maxVoxels;
          }
          const plan: WrapPlan = await planWrap({ store: this.#host.store, sources, options: wrapOptions });
          if (!plan.fits) {
            throw new Error(
              `Wrap grid ${plan.dims.join(" × ")} (${formatVoxelCount(plan.voxels)} voxels) exceeds limit of ${formatVoxelCount(plan.maxVoxels)} voxels.`,
            );
          }
          const result = await runWrap({
            store: this.#host.store,
            app: this.#host.state,
            name,
            sources,
            options: wrapOptions,
          });
          return {
            value: result,
            reportMesh: result.item.mesh,
            line: describeWrapReport(result.item.name, result),
          };
        });
      },
    };
  }

  patch(update: Partial<RepairCommandState>): void {
    if (this.#disposed) {
      return;
    }
    this.#state.update(update);
  }

  showReport(mesh: MeshHandle, line: string, failed: boolean): void {
    if (this.#disposed) {
      return;
    }
    this.#state.update({ report: { mesh, line, failed } });
    inspect.repair.report = line;
  }

  clearReport(): void {
    if (this.#disposed) {
      return;
    }
    const snap = this.#state.getSnapshot();
    if (snap.report !== null || snap.healerDelta !== null) {
      this.#state.update({ report: null, healerDelta: null });
    }
    inspect.repair.report = null;
  }

  dispose(): void {
    if (this.#disposed) {
      return;
    }
    this.#disposed = true;
    for (const cleanup of this.#cleanups.splice(0, this.#cleanups.length).reverse()) {
      cleanup();
    }
  }

  #units(): LengthUnit {
    return this.#host.state.view.getSnapshot().units;
  }

  #liveItems(): Item[] {
    const liveMeshes = this.#host.store.getSnapshot().meshes;
    return this.#host.state.scene.getSnapshot().items.filter((item) => liveMeshes.has(item.mesh));
  }

  #resolveLiveItem(mesh: MeshHandle | null | undefined): Item | null {
    if (mesh === null || mesh === undefined) {
      return null;
    }
    if (!this.#host.store.getSnapshot().meshes.has(mesh)) {
      return null;
    }
    return this.#host.state.scene.getSnapshot().items.find((item) => item.mesh === mesh) ?? null;
  }

  #resolveTarget(mesh?: MeshHandle): Item | null {
    if (this.#host.runner.busy) {
      return null;
    }
    const target = mesh !== undefined ? this.#resolveLiveItem(mesh) : this.#resolveLiveItem(this.#host.selectedItem?.mesh);
    if (target === null || target.locked) {
      return null;
    }
    return target;
  }

  #resolveItems(handles: readonly MeshHandle[]): Item[] {
    const byMesh = new Map<MeshHandle, Item>();
    for (const item of this.#liveItems()) {
      byMesh.set(item.mesh, item);
    }
    const out: Item[] = [];
    const seen = new Set<MeshHandle>();
    for (const handle of handles) {
      if (seen.has(handle)) {
        continue;
      }
      const item = byMesh.get(handle);
      if (item !== undefined) {
        seen.add(handle);
        out.push(item);
      }
    }
    return out;
  }

  #resolveWrapSources(handles?: readonly MeshHandle[]): Item[] | null {
    if (this.#host.runner.busy) {
      return null;
    }
    const liveItems = this.#liveItems();
    const sources =
      handles !== undefined
        ? this.#resolveItems(handles)
        : hullSources(
            liveItems,
            this.#host.state.scene.getSnapshot().multi,
            this.#resolveLiveItem(this.#host.selectedItem?.mesh),
          );
    return sources.length > 0 ? sources : null;
  }

  #clearIfMesh(mesh: MeshHandle): void {
    const snap = this.#state.getSnapshot();
    if (snap.report?.mesh === mesh || snap.healerDelta?.mesh === mesh) {
      this.clearReport();
    }
  }

  #clearIfRemoved(): void {
    const snap = this.#state.getSnapshot();
    const liveMeshes = this.#host.store.getSnapshot().meshes;
    const staleReport = snap.report !== null && !liveMeshes.has(snap.report.mesh);
    const staleDelta = snap.healerDelta !== null && !liveMeshes.has(snap.healerDelta.mesh);
    if (staleReport || staleDelta) {
      this.clearReport();
    }
  }

  #run<T>(
    id: string,
    label: string,
    detailTarget: Item,
    fn: (ctx: { markNoOp: () => void; signal: AbortSignal }) => Promise<{
      value: T;
      reportMesh: MeshHandle;
      line: string;
      healerDelta?: HealerDeltaLine;
    }>,
  ): Promise<T | undefined> {
    return this.#host.runner.run(
      {
        id,
        label,
        detail: detailTarget.name,
        onError: (err) => {
          if (!this.#disposed) {
            const line = `${label} failed: ${errorMessage(err)}`;
            this.#state.update({
              report: { mesh: detailTarget.mesh, line, failed: true },
              healerDelta: null,
            });
            inspect.repair.report = line;
          }
        },
      },
      async (ctx) => {
        inspect.repair.busy = label;
        try {
          const result = await fn(ctx);
          if (ctx.signal.aborted || this.#disposed) {
            return undefined;
          }
          this.#state.update({
            report: { mesh: result.reportMesh, line: result.line, failed: false },
            healerDelta: result.healerDelta ?? null,
          });
          inspect.repair.report = result.line;
          return result.value;
        } finally {
          if (inspect.repair.busy === label) {
            inspect.repair.busy = null;
          }
        }
      },
    );
  }
}
