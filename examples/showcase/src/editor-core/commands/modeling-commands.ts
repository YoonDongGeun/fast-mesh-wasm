// Headless modeling commands (`boolean`, `batchBoolean`, `planeCut`, `offset`, `shell`,
// `simplify`, `subdivide`, `remesh`, `convexHull`, `extrudeBase`) backed by `ExternalStore`
// and `CommandRunner`. Zero React, Three.js, DOM, or `features/` imports.
import type {
  BooleanMethod,
  BooleanOp,
  CutReport,
  ExtrudeBaseOptions,
  ExtrudeBaseResult,
  IsotropicRemeshOptions,
  MeshHandle,
  OffsetReport,
  ShellReport,
  SimplifyReport,
  SubdivideReport,
  SurfaceRemeshReport,
} from "fast-mesh-wasm";
import type { CommandRunner } from "fast-mesh-wasm/editor";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { AppState, Item } from "../../app/state/app-state";
import { ExternalStore } from "../../app/state/external-store";
import { batchBlocked, batchInputs, describeBatchBoolean } from "../../engine/ops/batch-boolean-plan";
import {
  type BatchBooleanRunResult,
  type BooleanOperation,
  type BooleanRunResult,
  type ConvexHullRunResult,
  type CutAxis,
  type CutKeepSide,
  type OffsetModeAlgorithm,
  runBatchBoolean,
  runBooleanCsg,
  runConvexHull,
  runExtrudeBase,
  runIsotropicRemesh,
  runOffset,
  runPlaneCut,
  runShell,
  runSimplify,
  runSubdivide,
} from "../../engine/workbench-ops";
import { describeReport, hullSources } from "../../shared/domain/repair-metrics";
import { formatLength, type LengthUnit } from "../../shared/ux/units";
import { runInOneStep } from "./run-in-one-step";
import type { AsyncEditorCommand } from "./scene-commands";

/** Narrow structural host satisfied by `Editor` (avoids circular runtime/type imports). */
export interface ModelingCommandHost {
  readonly store: SceneStore;
  readonly state: AppState;
  readonly runner: CommandRunner;
  readonly lifetime: AbortSignal;
  readonly selectedMesh: MeshHandle | null;
  readonly selectedItem: Item | null;
}

/** A world axis with a sign for `extrudeBase`. */
export type SignedAxis = "+x" | "-x" | "+y" | "-y" | "+z" | "-z";

/** Whether `simplify` targets a percentage of live triangles or an explicit count. */
export type SimplifyMode = "percent" | "count";

/** One modeling op's report line (or its error). */
export interface ModelingReport {
  readonly label: string;
  readonly text: string;
  readonly error?: boolean;
}

/** Snapshot exposed by `ModelingCommands.state` (`ExternalStore`). */
export interface ModelingCommandState {
  readonly boolTarget: MeshHandle | null;
  readonly boolSource: MeshHandle | null;
  readonly boolOp: BooleanOperation;
  readonly keepOriginals: boolean;
  readonly batchOp: BooleanOp;
  readonly batchKeepInputs: boolean;
  readonly batchMethod: BooleanMethod;
  readonly cutAxis: CutAxis;
  readonly cutCustomNormal: readonly [number, number, number];
  readonly cutOffset: number;
  readonly cutCap: boolean;
  readonly cutKeepSide: CutKeepSide;
  readonly offsetDistance: number;
  readonly offsetAlgorithm: OffsetModeAlgorithm;
  readonly offsetVoxelSize: string;
  readonly shellThickness: number;
  readonly simplifyMode: SimplifyMode;
  readonly simplifyPercent: number;
  readonly simplifyTarget: number;
  readonly simplifyPreserveBoundary: boolean;
  readonly subdivideIterations: number;
  readonly subdivideSmooth: boolean;
  readonly remeshTargetEdge: number | null;
  readonly remeshIterations: number;
  readonly extrudeDirection: SignedAxis;
  readonly extrudeDistance: number;
  readonly extrudeTargetZ: number | null;
  readonly report: ModelingReport | null;
}

export interface BooleanCommandOptions {
  readonly target?: MeshHandle;
  readonly source?: MeshHandle;
  readonly op?: BooleanOperation;
  readonly keepOriginals?: boolean;
}

export interface BatchBooleanCommandOptions {
  readonly inputs?: readonly MeshHandle[];
  readonly op?: BooleanOp;
  readonly keepInputs?: boolean;
  readonly method?: BooleanMethod;
}

export interface PlaneCutCommandOptions {
  readonly mesh?: MeshHandle;
  readonly axis?: CutAxis;
  readonly customNormal?: readonly [number, number, number];
  readonly offset?: number;
  readonly cap?: boolean;
  readonly keepSide?: CutKeepSide;
}

export interface OffsetCommandOptions {
  readonly mesh?: MeshHandle;
  readonly distance?: number;
  readonly algorithm?: OffsetModeAlgorithm;
  readonly voxelSize?: string | number;
}

export interface ShellCommandOptions {
  readonly mesh?: MeshHandle;
  readonly thickness?: number;
}

export interface SimplifyCommandOptions {
  readonly mesh?: MeshHandle;
  readonly targetTriangles?: number;
  readonly percent?: number;
  readonly mode?: SimplifyMode;
  readonly preserveBoundary?: boolean;
}

export interface SubdivideCommandOptions {
  readonly mesh?: MeshHandle;
  readonly iterations?: number;
  readonly smooth?: boolean;
}

export interface RemeshCommandOptions {
  readonly mesh?: MeshHandle;
  readonly targetEdge?: number;
  readonly iterations?: number;
  readonly lockBoundaries?: boolean;
  readonly preserveCreases?: boolean;
  readonly creaseAngleDeg?: number;
}

export interface ConvexHullCommandOptions {
  readonly sources?: readonly MeshHandle[];
  readonly name?: string;
}

export interface ExtrudeBaseCommandOptions {
  readonly mesh?: MeshHandle;
  readonly direction?: SignedAxis;
  readonly distance?: number;
  readonly targetZ?: number | null;
  readonly allLoops?: boolean;
  readonly refine?: boolean;
}

const DEFAULT_REMESH_ITERATIONS = 5;
const MAX_REMESH_ITERATIONS = 64;
const DEFAULT_CREASE_ANGLE_DEG = 30;
const DEFAULT_BASE_DIRECTION: SignedAxis = "-z";

export function createInitialModelingState(): ModelingCommandState {
  return {
    boolTarget: null,
    boolSource: null,
    boolOp: "union",
    keepOriginals: true,
    batchOp: "union",
    batchKeepInputs: true,
    batchMethod: "manifold",
    cutAxis: "y",
    cutCustomNormal: [0, 1, 0],
    cutOffset: 0,
    cutCap: true,
    cutKeepSide: "+",
    offsetDistance: 0.5,
    offsetAlgorithm: "auto",
    offsetVoxelSize: "",
    shellThickness: 1,
    simplifyMode: "percent",
    simplifyPercent: 50,
    simplifyTarget: 500,
    simplifyPreserveBoundary: true,
    subdivideIterations: 1,
    subdivideSmooth: true,
    remeshTargetEdge: null,
    remeshIterations: DEFAULT_REMESH_ITERATIONS,
    extrudeDirection: DEFAULT_BASE_DIRECTION,
    extrudeDistance: 2,
    extrudeTargetZ: null,
    report: null,
  };
}

/** `current` while it is a mesh other than `primary`, else the first other mesh (or the first mesh). */
export function pickOtherMesh(
  items: readonly Item[],
  primary: MeshHandle | null,
  current: MeshHandle | null,
): MeshHandle | null {
  if (current !== null && items.some((i) => i.mesh === current) && current !== primary) {
    return current;
  }
  return items.find((i) => i.mesh !== primary)?.mesh ?? items[0]?.mesh ?? null;
}

/** The simplify target for a percentage of `triangles` (at least 1). */
export function simplifyTargetFor(triangles: number, percent: number): number {
  return Math.max(1, Math.round((triangles * percent) / 100));
}

/** Whether the offset runs on a voxel grid (BVH SDF, FH EDT): a zero distance then remeshes. */
export function isVoxelOffset(algorithm: OffsetModeAlgorithm): boolean {
  return algorithm === "bvhSdf" || algorithm === "fhEdt";
}

/**
 * Why Offset cannot run with these fields: a zero distance on the normal
 * offset (nothing to do), or a typed voxel size that is not positive.
 */
export function offsetBlocked(algorithm: OffsetModeAlgorithm, distance: number, voxelSize: string): boolean {
  return (
    (!isVoxelOffset(algorithm) && distance === 0) ||
    (isVoxelOffset(algorithm) && voxelSize !== "" && !(Number(voxelSize) > 0))
  );
}

class ModelingStateStore extends ExternalStore<ModelingCommandState> {
  update(patch: Partial<ModelingCommandState>): void {
    this.patch(patch);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function countLiveTriangles(indices: ArrayLike<number>): number {
  let count = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== 0 || indices[k + 1] !== 0 || indices[k + 2] !== 0) {
      count++;
    }
  }
  return count;
}

function positionsDigest(positions: ArrayLike<number>): string {
  const len = positions.length;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b1;
  if (ArrayBuffer.isView(positions) && positions.byteOffset % 4 === 0 && positions.byteLength % 4 === 0) {
    const u32 = new Uint32Array(positions.buffer, positions.byteOffset, positions.byteLength / 4);
    for (let i = 0; i < u32.length; i++) {
      const word = u32[i];
      h1 = Math.imul(h1 ^ word, 0x01000193);
      h2 = Math.imul(h2 ^ ((word >>> 16) | (word << 16)) ^ i, 0x85ebca6b);
    }
  } else {
    for (let i = 0; i < len; i++) {
      const v = positions[i];
      h1 = Math.imul(h1 ^ ((v * 1024) | 0), 0x01000193);
      h2 = Math.imul(h2 ^ i, 0x85ebca6b);
    }
  }
  return `${len}:${h1 >>> 0}:${h2 >>> 0}`;
}

function meanEdgeStats(positions: ArrayLike<number>, indices: ArrayLike<number>): { triangles: number; meanEdge: number } {
  let triangles = 0;
  let edgeSum = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] === 0 && indices[k + 1] === 0 && indices[k + 2] === 0) {
      continue;
    }
    const a = 3 * indices[k];
    const b = 3 * indices[k + 1];
    const c = 3 * indices[k + 2];
    edgeSum +=
      Math.hypot(positions[b] - positions[a], positions[b + 1] - positions[a + 1], positions[b + 2] - positions[a + 2]) +
      Math.hypot(positions[c] - positions[a], positions[c + 1] - positions[a + 1], positions[c + 2] - positions[a + 2]) +
      Math.hypot(positions[c] - positions[b], positions[c + 1] - positions[b + 1], positions[c + 2] - positions[b + 2]);
    triangles++;
  }
  return { triangles, meanEdge: triangles === 0 ? 0 : edgeSum / (3 * triangles) };
}

function defaultTargetEdge(meanEdge: number): number {
  return meanEdge > 0 && Number.isFinite(meanEdge) ? Number(meanEdge.toPrecision(3)) : 0;
}

function clampRemeshIterations(value: number): number {
  const n = Math.round(value);
  if (!Number.isFinite(n)) {
    return DEFAULT_REMESH_ITERATIONS;
  }
  return Math.max(1, Math.min(MAX_REMESH_ITERATIONS, n));
}

function describeIsotropicRemesh(r: SurfaceRemeshReport): string {
  const n = (v: number) => v.toLocaleString("en");
  const s = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;
  const dropped = r.uvsDropped ? " (UVs dropped)" : "";
  return (
    `${n(r.initialTriangles)} → ${n(r.finalTriangles)} triangles: ` +
    `${s(r.splits, "split")}, ${s(r.collapses, "collapse")}, ${s(r.flips, "flip")} ` +
    `in ${s(r.iterationsRun, "pass", "passes")}${dropped}`
  );
}

function hullMeshName(sources: readonly Item[]): string {
  return sources.length === 1 ? `${sources[0].name} hull` : `Hull of ${sources.length} meshes`;
}

function describeHull(r: { name: string; inputPoints: number; vertices: number; triangles: number }): string {
  return (
    `${r.name}: ${r.vertices.toLocaleString()} vertices, ${r.triangles.toLocaleString()} triangles ` +
    `from ${r.inputPoints.toLocaleString()} points`
  );
}

function signedAxisVector(axis: SignedAxis): [number, number, number] {
  const v: [number, number, number] = [0, 0, 0];
  v["xyz".indexOf(axis[1])] = axis[0] === "-" ? -1 : 1;
  return v;
}

function describeExtrudeBase(r: ExtrudeBaseResult, direction: SignedAxis, units: LengthUnit): string {
  const n = (count: number) => count.toLocaleString("en");
  const plural = (count: number, one: string, many = `${one}s`) => `${n(count)} ${count === 1 ? one : many}`;
  const at = direction[0] === "-" ? r.height : -r.height + 0;
  const crossing =
    r.selfIntersections === null || r.selfIntersections.length === 0
      ? ""
      : ` Warning: ${plural(r.selfIntersections.length, "face")} touch or cross each other.`;
  return (
    `${plural(r.loops.length, "loop")} to ${direction[1].toUpperCase()} = ${formatLength(at, units)}, ` +
    `${plural(r.wallTriangles, "wall")} and ${plural(r.capTriangles, "cap triangle")}.` +
    (r.flipped ? " The surface was turned to face outward." : "") +
    crossing
  );
}

/**
 * Headless modeling command module owning parameter state (`ExternalStore`),
 * stale boolean handle cleanup, and all modeling `EditorCommand` actions.
 */
export class ModelingCommands {
  readonly #host: ModelingCommandHost;
  readonly #state: ModelingStateStore;
  readonly #cleanups: (() => void)[] = [];
  #disposed = false;

  readonly state: ExternalStore<ModelingCommandState>;

  readonly boolean: AsyncEditorCommand<[options?: BooleanCommandOptions], BooleanRunResult | undefined>;
  readonly batchBoolean: AsyncEditorCommand<[options?: BatchBooleanCommandOptions], BatchBooleanRunResult | undefined>;
  readonly planeCut: AsyncEditorCommand<[options?: PlaneCutCommandOptions], CutReport | undefined>;
  readonly offset: AsyncEditorCommand<[options?: OffsetCommandOptions], OffsetReport | undefined>;
  readonly shell: AsyncEditorCommand<[options?: ShellCommandOptions], ShellReport | undefined>;
  readonly simplify: AsyncEditorCommand<[options?: SimplifyCommandOptions], SimplifyReport | undefined>;
  readonly subdivide: AsyncEditorCommand<[options?: SubdivideCommandOptions], SubdivideReport | undefined>;
  readonly remesh: AsyncEditorCommand<[options?: RemeshCommandOptions], SurfaceRemeshReport | undefined>;
  readonly convexHull: AsyncEditorCommand<[options?: ConvexHullCommandOptions], ConvexHullRunResult | undefined>;
  readonly extrudeBase: AsyncEditorCommand<[options?: ExtrudeBaseCommandOptions], ExtrudeBaseResult | undefined>;

  constructor(host: ModelingCommandHost) {
    this.#host = host;
    this.#state = new ModelingStateStore(createInitialModelingState());
    this.state = this.#state;

    if (!host.lifetime.aborted) {
      const onAbort = () => this.dispose();
      host.lifetime.addEventListener("abort", onAbort, { once: true });
      this.#cleanups.push(() => host.lifetime.removeEventListener("abort", onAbort));
      this.#cleanups.push(host.state.onItemRemoved((item) => this.#reconcileBooleanHandles(item.mesh)));
      this.#cleanups.push(host.store.subscribe(() => this.#reconcileBooleanHandles()));
    }

    this.boolean = {
      id: "modeling:boolean",
      label: "Boolean",
      canExecute: (options) => this.#resolveBooleanArgs(options) !== null,
      execute: async (options) => {
        const resolved = this.#resolveBooleanArgs(options);
        if (resolved === null) {
          return undefined;
        }
        return this.#runInOneStep(
          "modeling:boolean",
          "Boolean",
          `${resolved.target.name} ${resolved.op} ${resolved.source.name}`,
          async () => {
            const res = await runBooleanCsg({
              store: this.#host.store,
              app: this.#host.state,
              target: resolved.target,
              source: resolved.source,
              op: resolved.op,
              keepOriginals: resolved.keepOriginals,
            });
            return { value: res, text: `${res.name}: ${res.triangles.toLocaleString()} triangles` };
          },
        );
      },
    };

    this.batchBoolean = {
      id: "modeling:batch-boolean",
      label: "Multi-mesh boolean",
      canExecute: (options) => this.#resolveBatchBooleanArgs(options) !== null,
      execute: async (options) => {
        const resolved = this.#resolveBatchBooleanArgs(options);
        if (resolved === null) {
          return undefined;
        }
        return this.#runInOneStep(
          "modeling:batch-boolean",
          "Multi-mesh boolean",
          `${resolved.inputs.length} meshes`,
          async () => {
            const res = await runBatchBoolean({
              store: this.#host.store,
              app: this.#host.state,
              inputs: resolved.inputs,
              op: resolved.op,
              keepInputs: resolved.keepInputs,
              method: resolved.method,
            });
            return {
              value: res,
              text: describeBatchBoolean({
                op: resolved.op,
                inputs: resolved.inputs.length,
                name: res.name,
                triangles: res.triangles,
                keptInputs: resolved.keepInputs,
              }),
            };
          },
        );
      },
    };

    this.planeCut = {
      id: "modeling:plane-cut",
      label: "Plane cut",
      canExecute: (options) => this.#resolveTarget(options?.mesh) !== null,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        return this.#runInOneStep("modeling:plane-cut", "Plane cut", target.name, async () => {
          const r = await runPlaneCut({
            store: this.#host.store,
            mesh: target.mesh,
            axis: options?.axis ?? snap.cutAxis,
            customNormal: options?.customNormal ?? snap.cutCustomNormal,
            offset: options?.offset ?? snap.cutOffset,
            cap: options?.cap ?? snap.cutCap,
            keepSide: options?.keepSide ?? snap.cutKeepSide,
          });
          return {
            value: r,
            text: `Kept ${r.keptTriangles.toLocaleString()} tris (removed ${r.removedTriangles.toLocaleString()}, cap ${r.capTriangles.toLocaleString()})`,
            commit: !(r.removedTriangles === 0 && r.capTriangles === 0),
          };
        });
      },
    };

    this.offset = {
      id: "modeling:offset",
      label: "Offset",
      canExecute: (options) => this.#resolveOffsetArgs(options) !== null,
      execute: async (options) => {
        const resolved = this.#resolveOffsetArgs(options);
        if (resolved === null) {
          return undefined;
        }
        return this.#runStep("modeling:offset", "Offset", resolved.target.name, async () => {
          const r = await runOffset({
            store: this.#host.store,
            mesh: resolved.target.mesh,
            distance: resolved.distance,
            algorithm: resolved.algorithm,
            voxelSize: resolved.voxelSize,
          });
          const noOp =
            r.moved === 0 &&
            r.degenerateRemoved === 0 &&
            r.verticesRemoved === 0 &&
            r.verticesAdded === 0 &&
            r.trianglesAdded === 0 &&
            r.trianglesRemoved === 0 &&
            !r.uvsDropped;
          return { value: r, text: describeReport("offset", r, this.#units()), noOp };
        });
      },
    };

    this.shell = {
      id: "modeling:shell",
      label: "Shell",
      canExecute: (options) => {
        const thickness = options?.thickness ?? this.#state.getSnapshot().shellThickness;
        return this.#resolveTarget(options?.mesh) !== null && Number.isFinite(thickness) && thickness > 0;
      },
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        const thickness = options?.thickness ?? this.#state.getSnapshot().shellThickness;
        if (target === null || !Number.isFinite(thickness) || !(thickness > 0)) {
          return undefined;
        }
        return this.#runStep("modeling:shell", "Shell", target.name, async () => {
          const r = await runShell({
            store: this.#host.store,
            mesh: target.mesh,
            thickness,
          });
          const noOp =
            r.verticesAdded === 0 &&
            r.trianglesAdded === 0 &&
            r.loopsClosed === 0 &&
            r.degenerateRemoved === 0 &&
            r.verticesRemoved === 0;
          return { value: r, text: describeReport("shell", r, this.#units()), noOp };
        });
      },
    };

    this.simplify = {
      id: "modeling:simplify",
      label: "Simplify",
      canExecute: (options) => this.#resolveTarget(options?.mesh) !== null,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const liveTris = this.#liveTriangleCount(target);
        const targetTriangles =
          options?.targetTriangles !== undefined
            ? Math.max(1, Math.round(options.targetTriangles))
            : options?.percent !== undefined
              ? simplifyTargetFor(liveTris, options.percent)
              : (options?.mode ?? snap.simplifyMode) === "percent"
                ? simplifyTargetFor(liveTris, snap.simplifyPercent)
                : Math.max(1, Math.round(snap.simplifyTarget));
        const preserveBoundary = options?.preserveBoundary ?? snap.simplifyPreserveBoundary;
        return this.#runStep("modeling:simplify", "Simplify", target.name, async () => {
          const r = await runSimplify({
            store: this.#host.store,
            mesh: target.mesh,
            targetTriangles,
            preserveBoundary,
          });
          const noOp = r.collapsed === 0 && r.trianglesRemoved === 0 && r.verticesRemoved === 0;
          return { value: r, text: describeReport("simplify", r, this.#units()), noOp };
        });
      },
    };

    this.subdivide = {
      id: "modeling:subdivide",
      label: "Subdivide",
      canExecute: (options) => this.#resolveTarget(options?.mesh) !== null,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const levels = options?.iterations ?? this.#state.getSnapshot().subdivideIterations;
        return this.#runStep("modeling:subdivide", "Subdivide", target.name, async () => {
          const r = await runSubdivide({
            store: this.#host.store,
            mesh: target.mesh,
            levels,
          });
          return { value: r, text: describeReport("subdivide", r, this.#units()) };
        });
      },
    };

    this.remesh = {
      id: "modeling:remesh",
      label: "Isotropic remesh",
      canExecute: (options) => this.#resolveRemeshArgs(options) !== null,
      execute: async (options) => {
        const resolved = this.#resolveRemeshArgs(options);
        if (resolved === null) {
          return undefined;
        }
        return this.#runStep("modeling:remesh", "Isotropic remesh", resolved.target.name, async () => {
          const beforeDigest = this.#positionsDigest(resolved.target.mesh);
          const r = await runIsotropicRemesh({
            store: this.#host.store,
            mesh: resolved.target.mesh,
            options: resolved.remeshOptions,
          });
          const afterDigest = this.#positionsDigest(resolved.target.mesh);
          const noOp =
            r.iterationsRun === 0 ||
            (r.splits === 0 &&
              r.collapses === 0 &&
              r.flips === 0 &&
              r.initialTriangles === r.finalTriangles &&
              !r.uvsDropped &&
              beforeDigest !== null &&
              afterDigest === beforeDigest);
          return { value: r, text: describeIsotropicRemesh(r), noOp };
        });
      },
    };

    this.convexHull = {
      id: "modeling:convex-hull",
      label: "Convex hull",
      canExecute: (options) => this.#resolveHullSources(options?.sources) !== null,
      execute: async (options) => {
        const sources = this.#resolveHullSources(options?.sources);
        if (sources === null) {
          return undefined;
        }
        const name = options?.name ?? hullMeshName(sources);
        return this.#runStep("modeling:convex-hull", "Convex hull", name, async () => {
          const r = await runConvexHull({
            store: this.#host.store,
            app: this.#host.state,
            name,
            sources,
          });
          return { value: r, text: describeHull({ ...r, name: r.item.name }) };
        });
      },
    };

    this.extrudeBase = {
      id: "modeling:extrude-base",
      label: "Extrude base",
      canExecute: (options) => this.#resolveTarget(options?.mesh) !== null,
      execute: async (options) => {
        const target = this.#resolveTarget(options?.mesh);
        if (target === null) {
          return undefined;
        }
        const snap = this.#state.getSnapshot();
        const direction = options?.direction ?? snap.extrudeDirection;
        const targetZ = options?.targetZ !== undefined ? options.targetZ : snap.extrudeTargetZ;
        const distance = options?.distance ?? snap.extrudeDistance;
        const extrudeOptions: ExtrudeBaseOptions = {
          direction: signedAxisVector(direction),
          ...(targetZ === null ? { offset: distance } : { height: direction[0] === "-" ? targetZ : -targetZ + 0 }),
          loops: options?.allLoops ? "all" : "largest",
          refine: options?.refine ?? true,
        };
        return this.#runStep("modeling:extrude-base", "Extrude base", target.name, async () => {
          const r = await runExtrudeBase({
            store: this.#host.store,
            mesh: target.mesh,
            options: extrudeOptions,
          });
          const noOp =
            r.loops.length === 0 ||
            (r.baseVertices === 0 && r.capVertices === 0 && r.wallTriangles === 0 && r.capTriangles === 0 && !r.flipped);
          return { value: r, text: describeExtrudeBase(r, direction, this.#units()), noOp };
        });
      },
    };
  }

  patch(update: Partial<ModelingCommandState>): void {
    if (this.#disposed) {
      return;
    }
    this.#state.update(update);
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

  #resolveBooleanArgs(options?: BooleanCommandOptions): {
    target: Item;
    source: Item;
    op: BooleanOperation;
    keepOriginals: boolean;
  } | null {
    if (this.#host.runner.busy) {
      return null;
    }
    const snap = this.#state.getSnapshot();
    const liveItems = this.#liveItems();
    const targetHandle = options?.target ?? snap.boolTarget ?? this.#host.selectedItem?.mesh ?? null;
    const target = this.#resolveLiveItem(targetHandle);
    if (target === null) {
      return null;
    }
    const sourceHandle =
      options?.source !== undefined ? options.source : pickOtherMesh(liveItems, target.mesh, snap.boolSource);
    const source = this.#resolveLiveItem(sourceHandle);
    const keepOriginals = options?.keepOriginals ?? snap.keepOriginals;
    if (source === null || source.mesh === target.mesh || (!keepOriginals && (target.locked || source.locked))) {
      return null;
    }
    return { target, source, op: options?.op ?? snap.boolOp, keepOriginals };
  }

  #resolveBatchBooleanArgs(options?: BatchBooleanCommandOptions): {
    inputs: Item[];
    op: BooleanOp;
    keepInputs: boolean;
    method: BooleanMethod;
  } | null {
    if (this.#host.runner.busy) {
      return null;
    }
    const snap = this.#state.getSnapshot();
    const liveItems = this.#liveItems();
    const inputs =
      options?.inputs !== undefined
        ? this.#resolveItems(options.inputs)
        : batchInputs(this.#host.state.scene.getSnapshot().multi, this.#host.selectedMesh, liveItems);
    const keepInputs = options?.keepInputs ?? snap.batchKeepInputs;
    if (batchBlocked(inputs.length) !== null || (!keepInputs && inputs.some((i) => i.locked))) {
      return null;
    }
    return {
      inputs,
      op: options?.op ?? snap.batchOp,
      keepInputs,
      method: options?.method ?? snap.batchMethod,
    };
  }

  #resolveOffsetArgs(options?: OffsetCommandOptions): {
    target: Item;
    distance: number;
    algorithm: OffsetModeAlgorithm;
    voxelSize: number | undefined;
  } | null {
    const target = this.#resolveTarget(options?.mesh);
    if (target === null) {
      return null;
    }
    const snap = this.#state.getSnapshot();
    const algorithm = options?.algorithm ?? snap.offsetAlgorithm;
    const distance = options?.distance ?? snap.offsetDistance;
    const voxelSizeStr =
      options?.voxelSize === undefined
        ? snap.offsetVoxelSize
        : typeof options.voxelSize === "number"
          ? String(options.voxelSize)
          : options.voxelSize;
    if (offsetBlocked(algorithm, distance, voxelSizeStr)) {
      return null;
    }
    return {
      target,
      distance,
      algorithm,
      voxelSize: voxelSizeStr === "" ? undefined : Number(voxelSizeStr),
    };
  }

  #resolveRemeshArgs(options?: RemeshCommandOptions): {
    target: Item;
    remeshOptions: IsotropicRemeshOptions;
  } | null {
    const target = this.#resolveTarget(options?.mesh);
    if (target === null) {
      return null;
    }
    const snap = this.#state.getSnapshot();
    let stats: { triangles: number; meanEdge: number };
    try {
      const views = this.#host.store.scene.views(target.mesh);
      stats = meanEdgeStats(views.positions(), views.indices());
    } catch {
      return null;
    }
    if (stats.triangles === 0) {
      return null;
    }
    const targetEdge =
      options?.targetEdge !== undefined
        ? options.targetEdge
        : snap.remeshTargetEdge !== null
          ? snap.remeshTargetEdge
          : defaultTargetEdge(stats.meanEdge);
    if (!(targetEdge > 0) || !Number.isFinite(targetEdge)) {
      return null;
    }
    const preserveCreases = options?.preserveCreases ?? true;
    const remeshOptions: IsotropicRemeshOptions = {
      targetEdgeLength: targetEdge,
      iterations: clampRemeshIterations(options?.iterations ?? snap.remeshIterations),
      lockBoundaries: options?.lockBoundaries ?? true,
      lockCreases: preserveCreases,
      ...(preserveCreases ? { creaseAngleDeg: options?.creaseAngleDeg ?? DEFAULT_CREASE_ANGLE_DEG } : {}),
    };
    return { target, remeshOptions };
  }

  #resolveHullSources(handles?: readonly MeshHandle[]): Item[] | null {
    if (this.#host.runner.busy) {
      return null;
    }
    const liveItems = this.#liveItems();
    const sources =
      handles !== undefined
        ? this.#resolveItems(handles)
        : hullSources(liveItems, this.#host.state.scene.getSnapshot().multi, this.#resolveLiveItem(this.#host.selectedItem?.mesh));
    if (sources.length === 0) {
      return null;
    }
    return sources;
  }

  #positionsDigest(mesh: MeshHandle): string | null {
    try {
      return positionsDigest(this.#host.store.scene.views(mesh).positions());
    } catch {
      return null;
    }
  }

  #liveTriangleCount(target: Item): number {
    try {
      return countLiveTriangles(this.#host.store.scene.views(target.mesh).indices());
    } catch {
      return target.triangles;
    }
  }

  #reconcileBooleanHandles(removed?: MeshHandle): void {
    const snap = this.#state.getSnapshot();
    const liveMeshes = this.#host.store.getSnapshot().meshes;
    const liveItems = this.#host.state.scene.getSnapshot().items;
    const isLive = (mesh: MeshHandle) =>
      mesh !== removed && liveMeshes.has(mesh) && liveItems.some((item) => item.mesh === mesh);

    const nextTarget = snap.boolTarget !== null && !isLive(snap.boolTarget) ? null : snap.boolTarget;
    const nextSource = snap.boolSource !== null && !isLive(snap.boolSource) ? null : snap.boolSource;
    if (nextTarget !== snap.boolTarget || nextSource !== snap.boolSource) {
      this.#state.update({ boolTarget: nextTarget, boolSource: nextSource });
    }
  }

  #runStep<T>(
    id: string,
    label: string,
    detail: string,
    fn: () => Promise<{ value: T; text: string; noOp?: boolean }>,
  ): Promise<T | undefined> {
    return this.#host.runner.run(
      {
        id,
        label,
        detail,
        onError: (err) => {
          this.#state.update({ report: { label, text: errorMessage(err), error: true } });
        },
      },
      async (ctx) => {
        this.#state.update({ report: null });
        const result = await fn();
        if (result.noOp) {
          ctx.markNoOp();
        }
        this.#state.update({ report: { label, text: result.text } });
        return result.value;
      },
    );
  }

  /**
   * Runs workbench ops that manage an inner `inOneStep(...)` transaction via the
   * shared abort-safe `runInOneStep` helper.
   */
  #runInOneStep<T>(
    id: string,
    label: string,
    detail: string,
    fn: () => Promise<{ value: T; text: string; commit?: boolean }>,
  ): Promise<T | undefined> {
    return runInOneStep({
      runner: this.#host.runner,
      store: this.#host.store,
      id,
      label,
      detail,
      isDisposed: () => this.#disposed,
      onStart: () => {
        this.#state.update({ report: null });
      },
      onError: (err) => {
        if (!this.#disposed) {
          this.#state.update({ report: { label, text: errorMessage(err), error: true } });
        }
      },
      syncMeshes: () => {
        this.#host.state.syncMeshes(this.#host.store);
      },
      fn: async () => {
        const result = await fn();
        const setReport = () => {
          this.#state.update({ report: { label, text: result.text } });
        };
        return {
          value: result.value,
          commit: result.commit,
          onCommit: setReport,
          onNoOp: setReport,
        };
      },
    });
  }
}
