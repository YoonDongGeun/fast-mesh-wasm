// Pure formatting and label helpers for `RepairCommands`.
// Zero React, Three.js, DOM, `AppState`, or `features/` imports.
import type {
  DelaunayFlipReport,
  DenoiseReport,
  FillContinuity,
  FillContinuityStats,
  RepairOp,
} from "fast-mesh-wasm";
import type { WrapRunResult } from "../../../engine/workbench-ops";
import { type AnalysisSummary, plural } from "../../../shared/domain/repair-metrics";
import { formatBytes } from "../../../shared/ux/format";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import type { Item } from "../../document/editor-document";

const DEFAULT_GAP_SHARE = 0.02;

export const REPAIR_OP_LABELS: Partial<Record<RepairOp["op"], string>> = {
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

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function continuityGrade(continuity: FillContinuity): string {
  return continuity === "flat" ? "G0" : continuity === "tangent" ? "G1" : "G2";
}

function beforeAfter(n: readonly [number, number], word: string, words = `${word}s`): string {
  return `${plural(n[0], word, words)} → ${n[1] === 0 ? "none" : plural(n[1], word, words)}`;
}

export function describeAutoRepairSummary(before: AnalysisSummary, after: AnalysisSummary): string {
  const degenerate: [number, number] = [before.degenerate + before.duplicate, after.degenerate + after.duplicate];
  return [
    beforeAfter([before.holes.length, after.holes.length], "hole"),
    beforeAfter([before.components.length, after.components.length], "component"),
    beforeAfter(degenerate, "degenerate triangle"),
    beforeAfter([before.orientationConflicts, after.orientationConflicts], "orientation conflict"),
  ].join(", ");
}

export function describeFillContinuity(modeLabel: string, stats: FillContinuityStats): string {
  if (stats.filledTriangles === 0) {
    return `Fill continuity (${modeLabel}): no matching holes filled`;
  }
  const islands = stats.islandLoopsMerged > 0 ? `, ${plural(stats.islandLoopsMerged, "island")} merged` : "";
  return `Fill continuity (${modeLabel}): +${plural(stats.filledTriangles, "triangle")}, +${plural(stats.filledVertices, "vertex", "vertices")}${islands}`;
}

export function largestScale(scale: readonly [number, number, number] | undefined): number {
  return scale === undefined ? 1 : Math.max(scale[0], scale[1], scale[2]);
}

function surfaceReadoutText(
  before: { meanNormalDeviation: number; minAngle: number },
  after: { meanNormalDeviation: number; minAngle: number },
): string {
  return (
    `mean normal deviation ${before.meanNormalDeviation.toFixed(2)}° → ${after.meanNormalDeviation.toFixed(2)}°, ` +
    `minimum angle ${before.minAngle.toFixed(2)}° → ${after.minAngle.toFixed(2)}°`
  );
}

export function describeDenoiseReport(r: DenoiseReport, unit: LengthUnit, scale: number): string {
  if (r.moved === 0) {
    return "Denoise: nothing to smooth";
  }
  const kept = r.reverted > 0 ? `, ${plural(r.reverted, "vertex", "vertices")} left in place` : "";
  return (
    `Denoise: moved ${plural(r.moved, "vertex", "vertices")} ` +
    `(max ${formatLength(r.maxDisplacement * scale, unit)})${kept}, ${surfaceReadoutText(r.before, r.after)}`
  );
}

export function describeDelaunayFlipsReport(r: DelaunayFlipReport): string {
  if (r.flips === 0) {
    return "Delaunay flips: nothing to flip";
  }
  const stopped = r.converged ? "" : " (stopped at the pass limit)";
  return `Delaunay flips: ${plural(r.flips, "edge")} in ${plural(r.passes, "pass", "passes")}${stopped}, ${surfaceReadoutText(r.before, r.after)}`;
}

export function defaultWrapGap(extent: number): number {
  return extent > 0 ? Number((extent * DEFAULT_GAP_SHARE).toPrecision(2)) : 0;
}

export function wrapMeshName(sources: readonly Item[]): string {
  return sources.length === 1 ? `${sources[0].name} wrap` : `Wrap of ${sources.length} meshes`;
}

export function describeWrapReport(name: string, r: Omit<WrapRunResult, "item">): string {
  const onto = r.projected > 0 ? `, ${r.projected.toLocaleString("en")} vertices on the input` : "";
  return (
    `${name}: ${r.vertices.toLocaleString("en")} vertices, ${r.triangles.toLocaleString("en")} triangles${onto} ` +
    `(grid ${r.plan.dims.join(" × ")}, ${formatBytes(r.plan.bytes)})`
  );
}

export function formatVoxelCount(n: number): string {
  if (n < 1e4) return n.toLocaleString("en");
  if (n < 1e6) return `${(n / 1e3).toFixed(0)}k`;
  if (n < 1e9) return `${(n / 1e6).toFixed(1)}M`;
  return `${(n / 1e9).toFixed(1)}G`;
}
