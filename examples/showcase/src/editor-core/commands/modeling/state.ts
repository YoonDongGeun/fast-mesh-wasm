// Parameter state, option contracts, defaults, and pure validators for `ModelingCommands`.
// Zero React, Three.js, DOM, or `features/` imports.
import type { BooleanMethod, BooleanOp, MeshHandle } from "fast-mesh-wasm";
import { type CommandRunOptions, ExternalStore } from "fast-mesh-wasm/editor";
import type { BooleanOperation, CutAxis, CutKeepSide, OffsetModeAlgorithm } from "../../../engine/workbench-ops";
import type { Item } from "../../document/editor-document";
import type { CommandContext } from "../define-command";

/** Narrow structural host satisfied by `Editor`. */
export type ModelingCommandHost = Pick<
  CommandContext,
  "store" | "document" | "view" | "runner" | "lifetime" | "selectedMesh" | "selectedItem"
>;

/** A world axis with a sign for `extrudeBase`. */
export type SignedAxis = "+x" | "-x" | "+y" | "-y" | "+z" | "-z";

/** Whether `simplify` targets a percentage of live triangles or an explicit count. */
export type SimplifyMode = "percent" | "count";

/** Which way `extrudeFaces` extrudes: along region or vertex normals, or a world axis. */
export type FaceDirection = "region" | "vertex" | "x" | "y" | "z";

/** One modeling op's report line (or its error). */
export interface ModelingReport {
  readonly label: string;
  readonly text: string;
  readonly error?: boolean;
}

/** Snapshot exposed by `ModelingCommands.state` (`ExternalStore`). */
export interface ModelingCommandState {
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
  readonly extrudeFacesDistance: number;
  readonly extrudeFacesDirection: FaceDirection;
  readonly extrudeAllLoops: boolean;
  readonly extrudeRefine: boolean;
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

export interface ExtrudeFacesCommandOptions {
  readonly mesh?: MeshHandle;
  readonly triangles?: Uint32Array | readonly number[];
  readonly distance?: number;
  readonly direction?: FaceDirection;
}

export const DEFAULT_REMESH_ITERATIONS = 5;
export const MAX_REMESH_ITERATIONS = 64;
export const DEFAULT_CREASE_ANGLE_DEG = 30;
export const DEFAULT_BASE_DIRECTION: SignedAxis = "-z";

export function createInitialModelingState(): ModelingCommandState {
  return {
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
    extrudeFacesDistance: 1,
    extrudeFacesDirection: "region",
    extrudeAllLoops: false,
    extrudeRefine: true,
    report: null,
  };
}

export class ModelingStateStore extends ExternalStore<ModelingCommandState> {
  update(patch: Partial<ModelingCommandState>): void {
    this.patch(patch);
  }
}

/** Internal shared context passed to each modeling command submodule. */
export interface ModelingCommandDeps {
  readonly host: ModelingCommandHost;
  readonly state: ModelingStateStore;
  isDisposed(): boolean;
  /** Runs `fn` as one edit, and reports what came of it. */
  runStep<T>(
    step: Required<Pick<CommandRunOptions, "id" | "label" | "detail" | "changes">>,
    fn: () => Promise<{ value: T; text: string }>,
  ): Promise<T | undefined>;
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

/** Why Offset cannot run: zero distance on normal offset, or non-positive typed voxel size. */
export function offsetBlocked(algorithm: OffsetModeAlgorithm, distance: number, voxelSize: string): boolean {
  return (
    (!isVoxelOffset(algorithm) && distance === 0) ||
    (isVoxelOffset(algorithm) && voxelSize !== "" && !(Number(voxelSize) > 0))
  );
}

/** Whether Extrude Faces cannot run with these fields. */
export function extrudeFacesBlocked(selected: number, distance: number): boolean {
  return selected === 0 || !Number.isFinite(distance) || distance === 0;
}
