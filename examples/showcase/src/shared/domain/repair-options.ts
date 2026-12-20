// Pure repair parameter defaults, field parsers, auto-repair request builder,
// and report formatting shared across headless `editor-core` and `features/mesh-repair`.
import type {
  AutoRepairPreset,
  AutoRepairRequest,
  FillContinuity,
  RepairOp,
  RepairReport,
  SelfIntersectionMode,
} from "fast-mesh-wasm";
import type { LengthUnit } from "../ux/units";
import { describeReport } from "./repair-metrics";

/** "Any size" for Fill holes (an empty field): a bound past any real loop. */
export const AUTO_REPAIR_ANY_SIZE = 1e9;

/** Default Fill holes size limit: small and medium holes, not an open mesh's outer boundary. */
const DEFAULT_MAX_EDGES = 64;

/** Pure immutable snapshot of the repair panel's op parameters. */
export interface RepairOptionsSnapshot {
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

/** Default repair parameter values matching the repair panel. */
export const DEFAULT_REPAIR_OPTIONS: RepairOptionsSnapshot = {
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

/** The pipeline's live settings shared with per-op fields. */
export interface AutoRepairSettings {
  /** Vertices at most this far apart are welded (mesh units). */
  weldTolerance: number;
  /** Components with fewer triangles are removed. */
  minTriangles: number;
  /** Only holes with at most this many edges; 0 means any size. */
  maxEdges: number;
  /** Refine and fair each fill so it follows the surrounding curvature. */
  fair: boolean;
}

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

/** The request for `repair(mesh, request)`: one transaction (one undo step), all-or-nothing. */
export function buildAutoRepairRequest(settings: AutoRepairSettings): AutoRepairRequest {
  return {
    kind: "auto",
    weldTolerance: settings.weldTolerance,
    minTriangles: settings.minTriangles,
    maxEdges: settings.maxEdges > 0 ? settings.maxEdges : Number.POSITIVE_INFINITY,
    fair: settings.fair,
  };
}

/** Formats a single repair op report line, optionally converting mm lengths to `unit`. */
export function formatRepairOpReport(op: RepairOp["op"], report: RepairReport, unit?: LengthUnit): string {
  return describeReport(op, report, unit);
}
