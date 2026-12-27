// What the repair panel says of a mesh's analysis, and of the repairs that are
// not one of the engine's repair ops.
import type { BoundaryLoop, BridgeStats, FillContinuity, FillContinuityStats, JoinReport } from "fast-mesh-wasm";
import { type AnalysisSummary, plural } from "../../../shared/domain/repair-metrics";
import type { RepairOverlayKind } from "../../../shared/domain/view-types";

/** How many issues of each overlay kind the summary holds (beyond the one largest component). */
export function overlayIssueCounts(s: AnalysisSummary): Record<RepairOverlayKind, number> {
  return {
    holes: s.holes.length,
    nonManifold: s.nonManifoldEdges,
    degenerate: s.degenerate + s.duplicate,
    components: Math.max(0, s.components.length - 1),
  };
}

/** A hole of the summary with the raw analysis loop it came from (its index and vertices). */
export type HoleTarget = AnalysisSummary["holes"][number] & {
  /** Its place in the summary's list (largest first). */
  displayIndex: number;
  /** Its index among the raw analysis loops (the summary's place when not found). */
  loopIndex: number;
  /** The raw loop's vertices, when the raw analysis has that loop. */
  vertices: Uint32Array | undefined;
};

/** Matches each summary hole to its raw analysis loop (same smallest vertex and length). */
export function holeTargetsOf(summary: AnalysisSummary | null, rawLoops: readonly BoundaryLoop[]): HoleTarget[] {
  return (summary?.holes ?? []).map((h, displayIndex) => {
    const rawIdx = rawLoops.findIndex(
      (l) => l.closed && l.id.minVertex === h.id.minVertex && l.id.len === h.id.len,
    );
    const loopIndex = rawIdx >= 0 ? rawIdx : displayIndex;
    return { ...h, displayIndex, loopIndex, vertices: rawLoops[loopIndex]?.vertices };
  });
}

/** How smoothly a patch goes on from the surface around it, as modellers call it. */
export function continuityGrade(continuity: FillContinuity): string {
  return continuity === "flat" ? "G0" : continuity === "tangent" ? "G1" : "G2";
}

export function describeFillContinuity(continuity: FillContinuity, stats: FillContinuityStats): string {
  const label = `Fill continuity (${continuityGrade(continuity)})`;
  if (stats.filledTriangles === 0) {
    return `${label}: no matching holes filled`;
  }
  const islands = stats.islandLoopsMerged > 0 ? `, ${plural(stats.islandLoopsMerged, "island")} merged` : "";
  const vertices = plural(stats.filledVertices, "vertex", "vertices");
  return `${label}: +${plural(stats.filledTriangles, "triangle")}, +${vertices}${islands}`;
}

export function describeArcBridge(stats: BridgeStats): string {
  const added = `+${plural(stats.trianglesAdded, "triangle")}, +${plural(stats.verticesAdded, "vertex", "vertices")}`;
  return `${added} (arcs ${stats.arcAVertices}x${stats.arcBVertices}, ${plural(stats.resultingLoops, "loop")} left)`;
}

export function describeJoin(report: JoinReport): string {
  const copied = `${plural(report.verticesAdded, "vertex", "vertices")} and ${plural(report.trianglesAdded, "triangle")}`;
  return `Join: copied ${copied}, bridged ${plural(report.bridgeTrianglesAdded, "triangle")}`;
}
