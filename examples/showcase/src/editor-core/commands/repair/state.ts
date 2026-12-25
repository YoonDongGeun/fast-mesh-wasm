// Parameter state, option contracts, defaults, and internal deps for `RepairCommands`.
// Zero React, Three.js, DOM, or `features/` imports.
import type { AutoRepairPreset, FillContinuity, Indices, MeshHandle, SelfIntersectionMode } from "fast-mesh-wasm";
import { ExternalStore } from "fast-mesh-wasm/editor";
import type { RepairOptionsSnapshot } from "../../../shared/domain/repair-options";
import { DEFAULT_REPAIR_OPTIONS } from "../../../shared/domain/repair-options";
import type { LengthUnit } from "../../../shared/ux/units";
import type { Item } from "../../document/editor-document";
import type { CommandContext } from "../define-command";

/** Narrow structural host satisfied by `Editor`. */
export type RepairCommandHost = Pick<
  CommandContext,
  "store" | "document" | "view" | "runner" | "lifetime" | "selectedItem"
>;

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
  /** Only the selected faces, of which there must be some. */
  readonly selectedOnly?: boolean;
}

export interface DelaunayFlipsCommandOptions {
  readonly mesh?: MeshHandle;
  readonly dihedralLimit?: number;
  /** Only the selected faces, of which there must be some. */
  readonly selectedOnly?: boolean;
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

export const DEFAULT_DENOISE_ITERATIONS = 5;
export const DEFAULT_DENOISE_STRENGTH = 0.5;
export const DEFAULT_DENOISE_FEATURE_ANGLE_DEG = 45;
export const DEFAULT_DIHEDRAL_LIMIT_DEG = 10;
export const DEFAULT_WRAP_DETAIL = 128;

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

export class RepairStateStore extends ExternalStore<RepairCommandState> {
  update(patch: Partial<RepairCommandState>): void {
    this.patch(patch);
  }
}

export interface RepairStep {
  readonly id: string;
  readonly label: string;
  readonly target: Item;
  /** The meshes it repairs, `[]` when it only makes a new one. */
  readonly changes: readonly MeshHandle[];
}

/** Internal shared context passed to each repair command submodule. */
export interface RepairCommandDeps {
  readonly host: RepairCommandHost;
  readonly state: RepairStateStore;
  units(): LengthUnit;
  /** The mesh a command is to repair: the one given, or else the selected one. None while another command runs. */
  resolveTarget(mesh?: MeshHandle): Item | null;
  resolveWrapSources(handles?: readonly MeshHandle[]): Item[] | null;
  /** Runs `fn` as one edit named after `target`, and reports what came of it. */
  run<T>(
    step: RepairStep,
    fn: () => Promise<{
      value: T;
      reportMesh: MeshHandle;
      line: string;
      healerDelta?: HealerDeltaLine;
    }>,
  ): Promise<T | undefined>;
}
