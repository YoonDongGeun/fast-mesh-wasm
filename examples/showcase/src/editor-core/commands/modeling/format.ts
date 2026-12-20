// Pure report formatters and mesh/triangle lookup helpers for `ModelingCommands`.
import type {
  BooleanOperation,
  CutAxis,
} from "../../../engine/workbench-ops";
import type { ExtrudeBaseResult, ExtrudeFacesResult, MeshHandle, SurfaceRemeshReport } from "fast-mesh-wasm";
import { formatLength, type LengthUnit } from "../../../shared/ux/units";
import type { Item } from "../../document/editor-document";
import {
  DEFAULT_REMESH_ITERATIONS,
  MAX_REMESH_ITERATIONS,
  type ModelingCommandHost,
  type SignedAxis,
} from "./state";

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function liveItems(host: ModelingCommandHost): Item[] {
  const liveMeshes = host.store.getSnapshot().meshes;
  return host.document.getSnapshot().items.filter((item) => liveMeshes.has(item.mesh));
}

export function resolveLiveItem(host: ModelingCommandHost, mesh: MeshHandle | null | undefined): Item | null {
  if (mesh === null || mesh === undefined || !host.store.getSnapshot().meshes.has(mesh)) {
    return null;
  }
  return host.document.getSnapshot().items.find((item) => item.mesh === mesh) ?? null;
}

export function resolveMutableTarget(host: ModelingCommandHost, mesh?: MeshHandle): Item | null {
  if (host.runner.busy) {
    return null;
  }
  const target = mesh !== undefined ? resolveLiveItem(host, mesh) : resolveLiveItem(host, host.selectedItem?.mesh);
  return target === null || target.locked ? null : target;
}

export function resolveLiveItems(host: ModelingCommandHost, handles: readonly MeshHandle[]): Item[] {
  const byMesh = new Map<MeshHandle, Item>();
  for (const item of liveItems(host)) {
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

export function countLiveTriangles(indices: ArrayLike<number>): number {
  let count = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== 0 || indices[k + 1] !== 0 || indices[k + 2] !== 0) {
      count++;
    }
  }
  return count;
}

export function meanEdgeStats(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
): { triangles: number; meanEdge: number } {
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

export function defaultTargetEdge(meanEdge: number): number {
  return meanEdge > 0 && Number.isFinite(meanEdge) ? Number(meanEdge.toPrecision(3)) : 0;
}

export function clampRemeshIterations(value: number): number {
  const n = Math.round(value);
  if (!Number.isFinite(n)) {
    return DEFAULT_REMESH_ITERATIONS;
  }
  return Math.max(1, Math.min(MAX_REMESH_ITERATIONS, n));
}

export function signedAxisVector(axis: SignedAxis): [number, number, number] {
  const v: [number, number, number] = [0, 0, 0];
  v["xyz".indexOf(axis[1])] = axis[0] === "-" ? -1 : 1;
  return v;
}

export function sanitizeLiveTriangles(indices: ArrayLike<number>, selected: ArrayLike<number>): Uint32Array {
  const clean: number[] = [];
  for (let i = 0; i < selected.length; i++) {
    const tri = selected[i];
    const base = tri * 3;
    if (
      Number.isInteger(tri) &&
      tri >= 0 &&
      base + 2 < indices.length &&
      !(indices[base] === 0 && indices[base + 1] === 0 && indices[base + 2] === 0)
    ) {
      clean.push(tri);
    }
  }
  if (clean.length === 0) {
    return new Uint32Array(0);
  }
  clean.sort((a, b) => a - b);
  let unique = 1;
  for (let i = 1; i < clean.length; i++) {
    if (clean[i] !== clean[unique - 1]) {
      clean[unique++] = clean[i];
    }
  }
  return Uint32Array.from(clean.slice(0, unique));
}

const fmtNum = (count: number) => count.toLocaleString("en");
const plural = (count: number, one: string, many = `${one}s`) => `${fmtNum(count)} ${count === 1 ? one : many}`;

function crossingNote(crossing: Uint32Array | null): string {
  return crossing === null || crossing.length === 0
    ? ""
    : ` Warning: ${plural(crossing.length, "face")} touch or cross each other.`;
}

export function describeIsotropicRemesh(r: SurfaceRemeshReport): string {
  const dropped = r.uvsDropped ? " (UVs dropped)" : "";
  return (
    `${fmtNum(r.initialTriangles)} → ${fmtNum(r.finalTriangles)} triangles: ` +
    `${plural(r.splits, "split")}, ${plural(r.collapses, "collapse")}, ${plural(r.flips, "flip")} ` +
    `in ${plural(r.iterationsRun, "pass", "passes")}${dropped}`
  );
}

export function hullMeshName(sources: readonly Item[]): string {
  return sources.length === 1 ? `${sources[0].name} hull` : `Hull of ${sources.length} meshes`;
}

export function describeHull(r: { name: string; inputPoints: number; vertices: number; triangles: number }): string {
  return (
    `${r.name}: ${r.vertices.toLocaleString()} vertices, ${r.triangles.toLocaleString()} triangles ` +
    `from ${r.inputPoints.toLocaleString()} points`
  );
}

export function describeExtrudeBase(r: ExtrudeBaseResult, direction: SignedAxis, units: LengthUnit): string {
  const at = direction[0] === "-" ? r.height : -r.height + 0;
  return (
    `${plural(r.loops.length, "loop")} to ${direction[1].toUpperCase()} = ${formatLength(at, units)}, ` +
    `${plural(r.wallTriangles, "wall")} and ${plural(r.capTriangles, "cap triangle")}.` +
    (r.flipped ? " The surface was turned to face outward." : "") +
    crossingNote(r.selfIntersections)
  );
}

export function describeExtrudeFaces(r: ExtrudeFacesResult, distance: number, units: LengthUnit): string {
  return (
    `${plural(r.capTriangles, "face")} in ${plural(r.regions, "region")} by ${formatLength(distance, units)}, ` +
    `${plural(r.wallTriangles.length, "wall triangle")}.${crossingNote(r.selfIntersections)}`
  );
}

/** The Boolean operations and their button labels. */
export const BOOLEAN_OPERATIONS: readonly (readonly [BooleanOperation, string])[] = [
  ["union", "Union"],
  ["intersect", "Intersection"],
  ["subtract", "Difference"],
];

/** The simplify percentage field: 1 to 100; an empty or invalid entry reads as 50. */
export function simplifyPercentInput(text: string): number {
  return Math.max(1, Math.min(100, Number(text) || 50));
}

/** The simplify triangle-count field: a whole number of at least 1. */
export function triangleCountInput(text: string): number {
  return Math.max(1, Math.round(Number(text) || 1));
}

/** The cut offset slider's range along `axis`: the mesh's extent padded by a quarter (at least 1) each side. */
export function cutRangeAlong(
  ext: { readonly min: readonly number[]; readonly max: readonly number[]; readonly extents: readonly number[] },
  axis: CutAxis,
): [number, number] {
  const idx = axis === "x" ? 0 : axis === "y" ? 1 : 2;
  const pad = Math.max(ext.extents[idx] * 0.25, 1);
  return [ext.min[idx] - pad, ext.max[idx] + pad];
}
