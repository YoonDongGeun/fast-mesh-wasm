/**
 * The Mesh Healer's defect detection (#235), read from `analyze` and the
 * mesh's own buffers: sliver faces, orientation-conflict edges, inverted
 * closed shells and self-intersecting triangle pairs, their counts, and the
 * spatially bounded hotspots the camera focuses on. Pure data: the 3D
 * overlays in `ui/healer-overlays.ts` draw what these return.
 */
import type { Analysis } from "fast-mesh-wasm";
import type { Vec3 } from "../../../io/mesh-data";
import type { HealerOverlayKind, RepairOverlayKind } from "../../../editor-core/state/types";
import {
  countHealerOverlays,
  detectInvertedClosedComponents,
  detectOrientationConflictEdges,
  detectSelfIntersectingTriangles,
  detectSliverTriangles,
  type HealerOverlayCounts,
  trianglesIntersect,
} from "../../../shared/domain/healer-metrics";

export {
  countHealerOverlays,
  detectInvertedClosedComponents,
  detectOrientationConflictEdges,
  detectSelfIntersectingTriangles,
  detectSliverTriangles,
  type HealerOverlayCounts,
  trianglesIntersect,
};

export const HEALER_OVERLAY_KINDS: readonly HealerOverlayKind[] = [
  "selfIntersections",
  "inverted",
  "slivers",
];

/** Whether `kind` is one of the healer's own overlay kinds (not a repair overlay's). */
export function isHealerOverlayKind(kind: RepairOverlayKind | HealerOverlayKind): kind is HealerOverlayKind {
  return (HEALER_OVERLAY_KINDS as readonly string[]).includes(kind);
}

export interface DefectHotspot {
  id: string;
  kind: RepairOverlayKind | HealerOverlayKind;
  label: string;
  count: number;
  center: Vec3;
  radius: number;
}

function triangleBounds(
  positions: Float32Array,
  triIndices: Iterable<number>,
  indices: Uint32Array,
): { center: Vec3; radius: number } {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let count = 0;
  for (const tri of triIndices) {
    const base = tri * 3;
    for (let k = 0; k < 3; k++) {
      const vi = indices[base + k] ?? 0;
      const o = vi * 3;
      const x = positions[o] ?? 0;
      const y = positions[o + 1] ?? 0;
      const z = positions[o + 2] ?? 0;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
      count++;
    }
  }
  if (count === 0) {
    return { center: [0, 0, 0], radius: 0.1 };
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const cz = (minZ + maxZ) * 0.5;
  const dx = maxX - minX;
  const dy = maxY - minY;
  const dz = maxZ - minZ;
  const radius = Math.max(Math.hypot(dx, dy, dz) * 0.5, 0.05);
  return { center: [cx, cy, cz], radius };
}

function vertexListBounds(positions: Float32Array, vertices: Iterable<number>): { center: Vec3; radius: number } {
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  let count = 0;
  for (const vi of vertices) {
    const o = vi * 3;
    const x = positions[o] ?? 0;
    const y = positions[o + 1] ?? 0;
    const z = positions[o + 2] ?? 0;
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
    count++;
  }
  if (count === 0) {
    return { center: [0, 0, 0], radius: 0.1 };
  }
  return {
    center: [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5],
    radius: Math.max(Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) * 0.5, 0.05),
  };
}

/**
 * Extracts clickable defect hotspots ordered by severity for camera click-to-focus.
 */
export function extractDefectHotspots(
  analysis: Analysis,
  positions: Float32Array,
  indices: Uint32Array,
  maxItems = 12,
): DefectHotspot[] {
  const spots: DefectHotspot[] = [];

  // Closed boundary loops (holes), largest first.
  const closedLoops = analysis.loops.filter((l) => l.closed).sort((a, b) => b.vertices.length - a.vertices.length);
  for (let i = 0; i < Math.min(3, closedLoops.length); i++) {
    const loop = closedLoops[i]!;
    const { center, radius } = vertexListBounds(positions, loop.vertices);
    spots.push({
      id: `hole-${i}`,
      kind: "holes",
      label: `Hole #${i + 1} (${loop.id.len} edges)`,
      count: loop.id.len,
      center,
      radius,
    });
  }

  // Non-manifold edges.
  if (analysis.nonManifoldEdgeList.length > 0) {
    const verts: number[] = [];
    for (const [a, b] of analysis.nonManifoldEdgeList) {
      verts.push(a, b);
    }
    const { center, radius } = vertexListBounds(positions, verts);
    spots.push({
      id: "non-manifold",
      kind: "nonManifold",
      label: `Non-manifold edges (${analysis.nonManifoldEdges})`,
      count: analysis.nonManifoldEdges,
      center,
      radius,
    });
  }

  // Self-intersections when flagged.
  if (analysis.selfIntersects === true) {
    const siTris = detectSelfIntersectingTriangles(positions, indices);
    if (siTris.length > 0) {
      const { center, radius } = triangleBounds(positions, siTris, indices);
      spots.push({
        id: "self-intersections",
        kind: "selfIntersections",
        label: `Self-intersecting (${siTris.length} tris)`,
        count: siTris.length,
        center,
        radius,
      });
    }
  }

  // Inverted / orientation conflicts.
  const conflictEdges = detectOrientationConflictEdges(indices);
  if (conflictEdges.length > 0) {
    const { center, radius } = vertexListBounds(positions, conflictEdges);
    spots.push({
      id: "inverted-edges",
      kind: "inverted",
      label: `Orientation conflicts (${Math.floor(conflictEdges.length / 2)} edges)`,
      count: Math.floor(conflictEdges.length / 2),
      center,
      radius,
    });
  } else {
    const invTris = detectInvertedClosedComponents(analysis, positions, indices);
    if (invTris.length > 0) {
      const { center, radius } = triangleBounds(positions, invTris, indices);
      spots.push({
        id: "inverted-shell",
        kind: "inverted",
        label: `Inverted shell (${invTris.length} tris)`,
        count: invTris.length,
        center,
        radius,
      });
    }
  }

  // Sliver triangles.
  const slivers = detectSliverTriangles(positions, indices);
  if (slivers.length > 0) {
    const { center, radius } = triangleBounds(positions, slivers, indices);
    spots.push({
      id: "slivers",
      kind: "slivers",
      label: `Sliver faces (${slivers.length})`,
      count: slivers.length,
      center,
      radius,
    });
  }

  // Degenerate / duplicate triangles.
  const degenCount = analysis.degenerateList.length + analysis.duplicateList.length;
  if (degenCount > 0) {
    const tris = [...analysis.degenerateList, ...analysis.duplicateList];
    const { center, radius } = triangleBounds(positions, tris, indices);
    spots.push({
      id: "degenerate",
      kind: "degenerate",
      label: `Degenerate / duplicate (${degenCount})`,
      count: degenCount,
      center,
      radius,
    });
  }

  // Disconnected small components.
  const islands = analysis.components.filter((c) => !c.cavity);
  if (islands.length > 1) {
    const sorted = [...islands].sort((a, b) => a.triangles.length - b.triangles.length);
    const smallest = sorted[0];
    if (smallest !== undefined && smallest.triangles.length > 0) {
      const { center, radius } = triangleBounds(positions, smallest.triangles, indices);
      spots.push({
        id: "small-component",
        kind: "components",
        label: `Smallest island (${smallest.triangles.length} tris)`,
        count: islands.length - 1,
        center,
        radius,
      });
    }
  }

  return spots.slice(0, maxItems);
}
