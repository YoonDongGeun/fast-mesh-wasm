// 2-Point Screen-Line Cut & Multi-Point Curvature-Aware / Geodesic Seed Segmentation (#294).
// Supports:
//   1. 2-Point Line Cut: click Point A & Point B -> camera-aligned plane `(B - A) x viewDir`,
//      with 1-click Split into 2 Meshes, Keep Side A, or Keep Side B in 1 atomic Undo step.
//   2. 2+ Point Smart Segmentation: place 2 or more seed points on the mesh surface ->
//      curvature/concavity-weighted dual-graph watershed (or WASM geodesic Voronoi),
//      live color-coded partition preview, and 1-click Split into N Meshes in 1 atomic Undo step.
import type { CutReport, MeshHandle, Scene, SectionPlane, Vec3 } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import type { EditorDocument } from "../../../editor-core/document/editor-document";
import type { EditorWorkspace } from "../../../editor-core/state/editor-workspace";
import type { Item } from "../../../editor-core/state/types";

/** Narrow structural port satisfied by `Editor` document & workspace methods. */
export type SegmentCutPort = {
  adoptSceneMesh: EditorDocument["adoptSceneMesh"];
  setItemColor: EditorDocument["setItemColor"];
  removeMesh: EditorDocument["removeMesh"];
  getSnapshot(): { readonly items: readonly Item[] };
  pushHistoryStep: EditorWorkspace["pushHistoryStep"];
};

export interface SegmentSeed {
  readonly id: number;
  readonly triIndex: number;
  readonly vertexIndex: number;
  readonly point: Vec3;
  readonly colorHex: number;
  readonly colorCss: string;
  readonly label: string;
}

export type SegmentAlgorithm = "curvature" | "geodesic";
export type LineCutMode = "split" | "keepA" | "keepB";

export interface LineCutPlane {
  readonly origin: Vec3;
  readonly normal: Vec3;
  readonly pointA: Vec3;
  readonly pointB: Vec3;
  readonly length: number;
}

export interface SegmentPartitionResult {
  /** Per-triangle segment index (`0..seeds.length-1`), or `-1` for dead/degenerate triangles. */
  readonly labels: Int32Array;
  /** Number of triangles assigned to each seed index. */
  readonly counts: number[];
  /** Total live triangles partitioned. */
  readonly totalLive: number;
}

export const SEGMENT_PALETTE: readonly { hex: number; css: string }[] = [
  { hex: 0x3b82f6, css: "#3b82f6" }, // Blue
  { hex: 0x10b981, css: "#10b981" }, // Emerald
  { hex: 0xf59e0b, css: "#f59e0b" }, // Amber
  { hex: 0xf43f5e, css: "#f43f5e" }, // Rose
  { hex: 0x8b5cf6, css: "#8b5cf6" }, // Violet
  { hex: 0x06b6d4, css: "#06b6d4" }, // Cyan
  { hex: 0xf97316, css: "#f97316" }, // Orange
  { hex: 0xec4899, css: "#ec4899" }, // Pink
  { hex: 0x84cc16, css: "#84cc16" }, // Lime
  { hex: 0x6366f1, css: "#6366f1" }, // Indigo
];

export function segmentColorFor(index: number): { hex: number; css: string } {
  return SEGMENT_PALETTE[((index % SEGMENT_PALETTE.length) + SEGMENT_PALETTE.length) % SEGMENT_PALETTE.length];
}

/**
 * Computes the camera-aligned cutting plane passing through `pointA` and `pointB`:
 * `normal = normalize((B - A) x viewDir)` and `origin = (A + B) / 2`.
 * Returns `null` when `A` and `B` coincide.
 */
export function computeScreenLineCutPlane(
  pointA: Readonly<Vec3>,
  pointB: Readonly<Vec3>,
  viewDir: Readonly<Vec3>,
): LineCutPlane | null {
  const dx = pointB[0] - pointA[0];
  const dy = pointB[1] - pointA[1];
  const dz = pointB[2] - pointA[2];
  const length = Math.hypot(dx, dy, dz);
  if (length < 1e-6) {
    return null;
  }
  const ux = dx / length;
  const uy = dy / length;
  const uz = dz / length;

  let vx = viewDir[0];
  let vy = viewDir[1];
  let vz = viewDir[2];
  const vLen = Math.hypot(vx, vy, vz);
  if (vLen < 1e-6) {
    vx = 0;
    vy = 0;
    vz = -1;
  } else {
    vx /= vLen;
    vy /= vLen;
    vz /= vLen;
  }

  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  let nLen = Math.hypot(nx, ny, nz);

  // Degenerate fallback when the drawn line is parallel to viewDir.
  if (nLen < 1e-5) {
    const ax = Math.abs(ux) < 0.9 ? 1 : 0;
    const ay = Math.abs(ux) < 0.9 ? 0 : 1;
    const az = 0;
    nx = uy * az - uz * ay;
    ny = uz * ax - ux * az;
    nz = ux * ay - uy * ax;
    nLen = Math.hypot(nx, ny, nz);
    if (nLen < 1e-6) {
      return null;
    }
  }

  nx /= nLen;
  ny /= nLen;
  nz /= nLen;

  return {
    origin: [(pointA[0] + pointB[0]) * 0.5, (pointA[1] + pointB[1]) * 0.5, (pointA[2] + pointB[2]) * 0.5],
    normal: [nx, ny, nz],
    pointA: [pointA[0], pointA[1], pointA[2]],
    pointB: [pointB[0], pointB[1], pointB[2]],
    length,
  };
}

/** Triangle dual-graph representation (max 3 edge-adjacent neighbors per triangle). */
interface DualGraph {
  readonly triCount: number;
  readonly live: Uint8Array;
  readonly cx: Float32Array;
  readonly cy: Float32Array;
  readonly cz: Float32Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  readonly nz: Float32Array;
  /** Up to 3 neighbor triangle indices per triangle (`-1` when absent). */
  readonly neighbors: Int32Array;
}

function buildDualGraph(positions: ArrayLike<number>, indices: ArrayLike<number>): DualGraph {
  const triCount = Math.floor(indices.length / 3);
  const vertCount = Math.floor(positions.length / 3);
  const live = new Uint8Array(triCount);
  const cx = new Float32Array(triCount);
  const cy = new Float32Array(triCount);
  const cz = new Float32Array(triCount);
  const nx = new Float32Array(triCount);
  const ny = new Float32Array(triCount);
  const nz = new Float32Array(triCount);
  const neighbors = new Int32Array(triCount * 3);
  neighbors.fill(-1);

  // Spatially canonicalize coincident vertices so unwelded STLs and UV-seamed meshes
  // still have full dual-graph adjacency across shared geometric edges.
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let v = 0; v < vertCount; v++) {
    const x = positions[v * 3];
    const y = positions[v * 3 + 1];
    const z = positions[v * 3 + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const diag = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ);
  const invEps = diag > 1e-9 ? 1e5 / diag : 1e5;
  const canon = new Uint32Array(vertCount);
  const posMap = new Map<string, number>();
  let nextCanon = 0;
  for (let v = 0; v < vertCount; v++) {
    const qx = Math.round(positions[v * 3] * invEps);
    const qy = Math.round(positions[v * 3 + 1] * invEps);
    const qz = Math.round(positions[v * 3 + 2] * invEps);
    const k = `${qx},${qy},${qz}`;
    let id = posMap.get(k);
    if (id === undefined) {
      id = nextCanon++;
      posMap.set(k, id);
    }
    canon[v] = id;
  }

  const stride = Math.max(1, nextCanon + 1);
  const edgeToTri = new Map<number, number>();
  const neighborSlot = new Uint8Array(triCount);

  const linkEdge = (u: number, v: number, tri: number) => {
    const cu = canon[u];
    const cv = canon[v];
    if (cu === cv) return;
    const a = cu < cv ? cu : cv;
    const b = cu < cv ? cv : cu;
    const key = a * stride + b;
    const other = edgeToTri.get(key);
    if (other === undefined) {
      edgeToTri.set(key, tri);
    } else if (other !== tri) {
      const sA = neighborSlot[tri];
      if (sA < 3) {
        neighbors[tri * 3 + sA] = other;
        neighborSlot[tri] = sA + 1;
      }
      const sB = neighborSlot[other];
      if (sB < 3) {
        neighbors[other * 3 + sB] = tri;
        neighborSlot[other] = sB + 1;
      }
    }
  };

  for (let t = 0; t < triCount; t++) {
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    if ((i0 === 0 && i1 === 0 && i2 === 0) || i0 === i1 || i1 === i2 || i2 === i0) {
      continue;
    }
    if (i0 >= vertCount || i1 >= vertCount || i2 >= vertCount) {
      continue;
    }
    live[t] = 1;
    const x0 = positions[i0 * 3];
    const y0 = positions[i0 * 3 + 1];
    const z0 = positions[i0 * 3 + 2];
    const x1 = positions[i1 * 3];
    const y1 = positions[i1 * 3 + 1];
    const z1 = positions[i1 * 3 + 2];
    const x2 = positions[i2 * 3];
    const y2 = positions[i2 * 3 + 1];
    const z2 = positions[i2 * 3 + 2];

    cx[t] = (x0 + x1 + x2) / 3;
    cy[t] = (y0 + y1 + y2) / 3;
    cz[t] = (z0 + z1 + z2) / 3;

    const e1x = x1 - x0;
    const e1y = y1 - y0;
    const e1z = z1 - z0;
    const e2x = x2 - x0;
    const e2y = y2 - y0;
    const e2z = z2 - z0;
    const fx = e1y * e2z - e1z * e2y;
    const fy = e1z * e2x - e1x * e2z;
    const fz = e1x * e2y - e1y * e2x;
    const fLen = Math.hypot(fx, fy, fz);
    if (fLen > 1e-12) {
      nx[t] = fx / fLen;
      ny[t] = fy / fLen;
      nz[t] = fz / fLen;
    }

    linkEdge(i0, i1, t);
    linkEdge(i1, i2, t);
    linkEdge(i2, i0, t);
  }

  return { triCount, live, cx, cy, cz, nx, ny, nz, neighbors };
}

/** Compact binary min-heap keyed by float priority for fast multi-source Dijkstra. */
class MinHeap {
  #tri: number[] = [];
  #dist: number[] = [];

  get size(): number {
    return this.#tri.length;
  }

  push(tri: number, dist: number): void {
    const triArr = this.#tri;
    const distArr = this.#dist;
    let i = triArr.length;
    triArr.push(tri);
    distArr.push(dist);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (distArr[p] <= dist) break;
      triArr[i] = triArr[p];
      distArr[i] = distArr[p];
      i = p;
    }
    triArr[i] = tri;
    distArr[i] = dist;
  }

  pop(): { tri: number; dist: number } {
    const triArr = this.#tri;
    const distArr = this.#dist;
    const topTri = triArr[0];
    const topDist = distArr[0];
    const lastTri = triArr.pop()!;
    const lastDist = distArr.pop()!;
    const n = triArr.length;
    if (n > 0) {
      let i = 0;
      while (true) {
        const l = i * 2 + 1;
        const r = l + 1;
        let smallest = i;
        if (l < n && distArr[l] < (smallest === i ? lastDist : distArr[smallest])) {
          smallest = l;
        }
        if (r < n && distArr[r] < (smallest === i ? lastDist : distArr[smallest])) {
          smallest = r;
        }
        if (smallest === i) break;
        triArr[i] = triArr[smallest];
        distArr[i] = distArr[smallest];
        i = smallest;
      }
      triArr[i] = lastTri;
      distArr[i] = lastDist;
    }
    return { tri: topTri, dist: topDist };
  }
}

/** Smooths jagged boundaries by majority-vote flipping non-seed boundary triangles. */
function smoothPartitionBoundary(
  graph: DualGraph,
  labels: Int32Array,
  lockedSeedTris: ReadonlySet<number>,
  iterations: number,
): void {
  const { triCount, live, neighbors } = graph;
  const scratch = new Int32Array(triCount);
  for (let iter = 0; iter < iterations; iter++) {
    scratch.set(labels);
    let changed = false;
    for (let t = 0; t < triCount; t++) {
      if (!live[t] || lockedSeedTris.has(t)) continue;
      const cur = labels[t];
      if (cur < 0) continue;
      const n0 = neighbors[t * 3];
      const n1 = neighbors[t * 3 + 1];
      const n2 = neighbors[t * 3 + 2];
      const l0 = n0 >= 0 ? labels[n0] : -1;
      const l1 = n1 >= 0 ? labels[n1] : -1;
      const l2 = n2 >= 0 ? labels[n2] : -1;
      // If at least 2 adjacent faces agree on another label, flip to smooth the seam.
      let candidate = -1;
      if (l0 >= 0 && l0 !== cur && (l0 === l1 || l0 === l2)) {
        candidate = l0;
      } else if (l1 >= 0 && l1 !== cur && l1 === l2) {
        candidate = l1;
      }
      if (candidate >= 0) {
        scratch[t] = candidate;
        changed = true;
      }
    }
    if (!changed) break;
    labels.set(scratch);
  }
}

/** Assigns any disconnected/unreached live triangles to their nearest seed in 3D. */
function assignUnreachedTriangles(
  graph: DualGraph,
  labels: Int32Array,
  seedPositions: readonly Vec3[],
): void {
  const { triCount, live, cx, cy, cz } = graph;
  for (let t = 0; t < triCount; t++) {
    if (!live[t] || labels[t] >= 0) continue;
    let best = 0;
    let bestD2 = Infinity;
    const x = cx[t];
    const y = cy[t];
    const z = cz[t];
    for (let s = 0; s < seedPositions.length; s++) {
      const sp = seedPositions[s];
      const dx = x - sp[0];
      const dy = y - sp[1];
      const dz = z - sp[2];
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        best = s;
      }
    }
    labels[t] = best;
  }
}

function summarizePartition(graph: DualGraph, labels: Int32Array, seedCount: number): SegmentPartitionResult {
  const counts = new Array<number>(seedCount).fill(0);
  let totalLive = 0;
  for (let t = 0; t < graph.triCount; t++) {
    if (!graph.live[t]) {
      labels[t] = -1;
      continue;
    }
    totalLive++;
    const l = labels[t];
    if (l >= 0 && l < seedCount) {
      counts[l]++;
    }
  }
  return { labels, counts, totalLive };
}

/**
 * Curvature- and concavity-weighted multi-source watershed segmentation over the
 * triangle dual graph. Supports 2 or more seeds (`seeds.length >= 2`).
 * Crossing concave valleys/creases incurs a steep curvature penalty so segment
 * boundaries naturally snap to anatomical grooves, joints, and sharp features.
 */
export function segmentMeshByCurvature(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  seeds: readonly Pick<SegmentSeed, "triIndex" | "point">[],
  options: { curvatureSensitivity?: number; smoothBoundary?: boolean } = {},
): SegmentPartitionResult {
  const graph = buildDualGraph(positions, indices);
  const labels = new Int32Array(graph.triCount);
  labels.fill(-1);
  if (seeds.length === 0 || graph.triCount === 0) {
    return { labels, counts: seeds.map(() => 0), totalLive: 0 };
  }

  const sensitivity = Math.max(0, options.curvatureSensitivity ?? 6);
  const smooth = options.smoothBoundary ?? true;
  const dist = new Float64Array(graph.triCount);
  dist.fill(Infinity);
  const heap = new MinHeap();
  const lockedSeeds = new Set<number>();
  const seedPoints: Vec3[] = [];

  for (let s = 0; s < seeds.length; s++) {
    let t = seeds[s].triIndex;
    if (t < 0 || t >= graph.triCount || !graph.live[t]) {
      // Find closest live triangle to the seed point if triIndex is stale.
      let bestT = -1;
      let bestD2 = Infinity;
      const p = seeds[s].point;
      for (let k = 0; k < graph.triCount; k++) {
        if (!graph.live[k]) continue;
        const d2 =
          (graph.cx[k] - p[0]) ** 2 + (graph.cy[k] - p[1]) ** 2 + (graph.cz[k] - p[2]) ** 2;
        if (d2 < bestD2) {
          bestD2 = d2;
          bestT = k;
        }
      }
      t = bestT;
    }
    if (t >= 0) {
      dist[t] = 0;
      labels[t] = s;
      lockedSeeds.add(t);
      heap.push(t, 0);
      seedPoints.push([graph.cx[t], graph.cy[t], graph.cz[t]]);
    } else {
      seedPoints.push([seeds[s].point[0], seeds[s].point[1], seeds[s].point[2]]);
    }
  }

  const { cx, cy, cz, nx, ny, nz, neighbors } = graph;

  while (heap.size > 0) {
    const { tri: u, dist: du } = heap.pop();
    if (du > dist[u]) continue;
    const labelU = labels[u];
    const base = u * 3;
    for (let k = 0; k < 3; k++) {
      const v = neighbors[base + k];
      if (v < 0) continue;
      const ddx = cx[v] - cx[u];
      const ddy = cy[v] - cy[u];
      const ddz = cz[v] - cz[u];
      const euclid = Math.max(1e-6, Math.hypot(ddx, ddy, ddz));

      let weight = euclid;
      if (sensitivity > 0) {
        let dotN = nx[u] * nx[v] + ny[u] * ny[v] + nz[u] * nz[v];
        if (dotN > 1) dotN = 1;
        else if (dotN < -1) dotN = -1;
        const dihedral = Math.acos(dotN);
        const normAngle = dihedral / Math.PI;
        // Concave crease test: neighbor centroid lies in front of face u's outward normal.
        const isConcave = ddx * nx[u] + ddy * ny[u] + ddz * nz[u] > 1e-6 * euclid;
        const penalty = isConcave
          ? 8.0 * Math.pow(normAngle, 1.35)
          : 1.5 * normAngle * normAngle;
        weight = euclid * (1 + sensitivity * penalty);
      }

      const nd = du + weight;
      if (nd < dist[v]) {
        dist[v] = nd;
        labels[v] = labelU;
        heap.push(v, nd);
      }
    }
  }

  assignUnreachedTriangles(graph, labels, seedPoints);
  if (smooth && seeds.length >= 2) {
    smoothPartitionBoundary(graph, labels, lockedSeeds, 2);
  }
  return summarizePartition(graph, labels, seeds.length);
}

/**
 * Multi-seed geodesic Voronoi segmentation backed by WASM `scene.inspect.geodesicDistances`.
 * Works with both synchronous `Scene` and asynchronous `WorkerScene`.
 */
export async function segmentMeshByGeodesic(
  scene: Scene | WorkerScene,
  mesh: MeshHandle,
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  seeds: readonly Pick<SegmentSeed, "triIndex" | "vertexIndex" | "point">[],
  options: { smoothBoundary?: boolean } = {},
): Promise<SegmentPartitionResult> {
  const graph = buildDualGraph(positions, indices);
  const labels = new Int32Array(graph.triCount);
  labels.fill(-1);
  if (seeds.length === 0 || graph.triCount === 0) {
    return { labels, counts: seeds.map(() => 0), totalLive: 0 };
  }

  const distFields: Float32Array[] = [];
  for (const seed of seeds) {
    const d = await Promise.resolve(scene.inspect.geodesicDistances(mesh, [seed.vertexIndex]));
    distFields.push(d);
  }

  const lockedSeeds = new Set<number>();
  for (const s of seeds) {
    if (s.triIndex >= 0 && s.triIndex < graph.triCount && graph.live[s.triIndex]) {
      lockedSeeds.add(s.triIndex);
    }
  }

  for (let t = 0; t < graph.triCount; t++) {
    if (!graph.live[t]) continue;
    const i0 = indices[t * 3];
    const i1 = indices[t * 3 + 1];
    const i2 = indices[t * 3 + 2];
    let bestSeed = -1;
    let bestDist = Infinity;
    for (let s = 0; s < distFields.length; s++) {
      const field = distFields[s];
      const d0 = field[i0];
      const d1 = field[i1];
      const d2 = field[i2];
      if (!Number.isFinite(d0) || !Number.isFinite(d1) || !Number.isFinite(d2)) {
        continue;
      }
      const avg = (d0 + d1 + d2) / 3;
      if (avg < bestDist) {
        bestDist = avg;
        bestSeed = s;
      }
    }
    labels[t] = bestSeed;
  }

  assignUnreachedTriangles(
    graph,
    labels,
    seeds.map((s) => s.point),
  );
  if ((options.smoothBoundary ?? true) && seeds.length >= 2) {
    smoothPartitionBoundary(graph, labels, lockedSeeds, 2);
  }
  return summarizePartition(graph, labels, seeds.length);
}

/** Finds the closest vertex index of triangle `triIndex` to `localPoint`. */
export function nearestVertexOfTriangle(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
  triIndex: number,
  localPoint: Readonly<Vec3>,
): number {
  const base = triIndex * 3;
  if (base + 2 >= indices.length || triIndex < 0) {
    return 0;
  }
  let bestV = indices[base];
  let bestD2 = Infinity;
  for (let k = 0; k < 3; k++) {
    const v = indices[base + k];
    const dx = positions[v * 3] - localPoint[0];
    const dy = positions[v * 3 + 1] - localPoint[1];
    const dz = positions[v * 3 + 2] - localPoint[2];
    const d2 = dx * dx + dy * dy + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestV = v;
    }
  }
  return bestV;
}

/**
 * Executes a 2-point screen-line plane cut on `item` inside a single atomic Undo step
 * (`store.beginStep()` / `store.endStep()`). Works on both `Scene` and `WorkerScene`.
 */
export async function executeLineCut(params: {
  store: SceneStore;
  app: SegmentCutPort;
  item: Item;
  plane: LineCutPlane;
  mode: LineCutMode;
  cap: boolean;
}): Promise<{ report: CutReport; addedItem: Item | null }> {
  const { store, app, item, plane, mode, cap } = params;
  const flip = mode === "keepB" ? -1 : 1;
  const cutPlane: SectionPlane = {
    origin: [plane.origin[0], plane.origin[1], plane.origin[2]],
    normal: [plane.normal[0] * flip, plane.normal[1] * flip, plane.normal[2] * flip],
  };

  const bool = store.scene.boolean;
  if (!bool) {
    throw new Error("Boolean cut domain is unavailable on the current scene.");
  }

  const baseName = item.name.replace(/\.[^.]+$/, "");
  store.beginStep();
  try {
    const report = await Promise.resolve(bool.cut(item.mesh, cutPlane, { cap }));
    let addedItem: Item | null = null;
    if (mode === "split") {
      addedItem = app.adoptSceneMesh(store, report.removed, `${baseName} (Part B)`);
      const partBColor = segmentColorFor(1).hex;
      app.setItemColor(addedItem.mesh, partBColor);
      addedItem = app.getSnapshot().items.find((it) => it.mesh === report.removed) ?? addedItem;
    } else {
      (store.scene as unknown as { removeMesh: (m: MeshHandle) => void }).removeMesh(report.removed);
    }
    store.commitFrame();
    app.pushHistoryStep(
      mode === "split" ? "2-Point Split" : mode === "keepA" ? "2-Point Cut (Keep A)" : "2-Point Cut (Keep B)",
      item.name,
    );
    return { report, addedItem };
  } finally {
    store.endStep();
  }
}

/**
 * Splits `item` into individual scene meshes according to `labels` (one mesh per non-empty
 * seed partition), coalesced into a single atomic Undo step via `store.beginStep()`/`endStep()`.
 */
export async function executeSeedSplit(params: {
  store: SceneStore;
  app: SegmentCutPort;
  item: Item;
  seeds: readonly SegmentSeed[];
  labels: Int32Array;
  keepOriginal: boolean;
}): Promise<Item[]> {
  const { store, app, item, seeds, labels, keepOriginal } = params;
  const repair = store.scene.repair;
  if (!repair) {
    throw new Error("Repair domain is unavailable on the current scene.");
  }

  const buckets: number[][] = seeds.map(() => []);
  for (let t = 0; t < labels.length; t++) {
    const l = labels[t];
    if (l >= 0 && l < buckets.length) {
      buckets[l].push(t);
    }
  }
  const nonEmpty = buckets
    .map((tris, idx) => ({ tris, seed: seeds[idx], idx }))
    .filter((b) => b.tris.length > 0);
  if (nonEmpty.length < 2) {
    throw new Error("Need at least 2 non-empty segments to split.");
  }

  const baseName = item.name.replace(/\.[^.]+$/, "");
  const created: Item[] = [];

  store.beginStep();
  try {
    for (let i = 0; i < nonEmpty.length; i++) {
      const part = nonEmpty[i];
      const extracted = await Promise.resolve(
        repair.extractSelectedFaces(item.mesh, Uint32Array.from(part.tris)),
      );
      const adopted = app.adoptSceneMesh(store, extracted, `${baseName} — Segment ${i + 1}`);
      app.setItemColor(adopted.mesh, part.seed.colorHex);
      created.push(app.getSnapshot().items.find((it) => it.mesh === extracted) ?? adopted);
    }
    if (!keepOriginal) {
      app.removeMesh(store, item);
    }
    store.commitFrame();
    app.pushHistoryStep(`Segment Split (${created.length} parts)`, item.name);
    return created;
  } finally {
    store.endStep();
  }
}
