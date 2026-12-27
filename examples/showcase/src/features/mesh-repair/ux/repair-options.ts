// The numbers that the repairs go by: what they start at, and how the panel's
// fields are read.
import type { AutoRepairPreset, FillContinuity, SelfIntersectionMode } from "fast-mesh-wasm";

/** "Any size" for Fill holes (an empty field): a bound past any real loop. */
export const AUTO_REPAIR_ANY_SIZE = 1e9;

/** Default Fill holes size limit: small and medium holes, not an open mesh's outer boundary. */
const DEFAULT_MAX_EDGES = 64;

export interface RepairOptions {
  readonly weldTolerance: number;
  readonly minTriangles: number;
  readonly maxEdges: number;
  readonly fair: boolean;
  readonly continuity: FillContinuity;
  readonly refinePatch: boolean;
  readonly detectIslands: boolean;
  readonly preset: AutoRepairPreset;
  readonly siOverride: SelfIntersectionMode | "auto";
  readonly healSiMode: SelfIntersectionMode;
  readonly siVoxelSize: string;
  readonly arcAStart: number;
  readonly arcAEnd: number;
  readonly arcBStart: number;
  readonly arcBEnd: number;
  readonly partialTwist: number;
  readonly partialSubdiv: number;
  readonly loopMax: number;
}

export const DEFAULT_REPAIR_OPTIONS: RepairOptions = {
  weldTolerance: 1e-5,
  minTriangles: 500,
  maxEdges: DEFAULT_MAX_EDGES,
  fair: true,
  continuity: "curvature",
  refinePatch: true,
  detectIslands: true,
  preset: "general",
  siOverride: "auto",
  healSiMode: "deleteAndFill",
  siVoxelSize: "",
  arcAStart: 0,
  arcAEnd: 3,
  arcBStart: 0,
  arcBEnd: 3,
  partialTwist: 0,
  partialSubdiv: 1,
  loopMax: 128,
};

/** A whole-number field at least `min`; an empty or invalid entry reads as `min`. */
export function wholeAtLeast(text: string, min: number): number {
  return Math.max(min, Math.round(Number(text)) || min);
}

/** A whole-number field of either sign; an empty or invalid entry reads as 0. */
export function wholeNumber(text: string): number {
  return Math.round(Number(text)) || 0;
}

/** The optional voxel size field as a request field: a positive size, or none (automatic). */
export function voxelSizeField(text: string): { voxelSize?: number } {
  return text !== "" && Number(text) > 0 ? { voxelSize: Number(text) } : {};
}
