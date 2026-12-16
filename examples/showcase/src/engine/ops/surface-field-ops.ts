// Surface Field Analysis (Contact Distance, Thickness, Mean/Gaussian Curvature) and colormaps.
import type { FieldHandle, MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { OverlayBand, SurfaceColormap, SurfaceFieldState } from "../../shared/domain/view-types";
import type { SurfaceFieldPort } from "../ports";
import { addSnapshot, asSyncScene, extractLiveMeshData, isWorkerScene } from "./mesh-snapshot";

/**
 * Computes discrete Gaussian curvature `K = (2*pi - sum(angles)) / A_mixed` (angle defect / area)
 * per vertex slot (`NaN` for vertices not referenced by any live triangle).
 */
export function computeGaussianCurvature(positions: ArrayLike<number>, indices: ArrayLike<number>): Float32Array {
  const nVerts = Math.floor(positions.length / 3);
  const angleSum = new Float64Array(nVerts);
  const areaSum = new Float64Array(nVerts);
  const used = new Uint8Array(nVerts);
  const boundaryEdge = new Map<string, number>();

  const edgeKey = (u: number, v: number) => (u < v ? `${u}:${v}` : `${v}:${u}`);

  for (let k = 0; k + 2 < indices.length; k += 3) {
    const i0 = indices[k];
    const i1 = indices[k + 1];
    const i2 = indices[k + 2];
    if (i0 === 0 && i1 === 0 && i2 === 0) continue;
    if (i0 >= nVerts || i1 >= nVerts || i2 >= nVerts) continue;

    used[i0] = 1;
    used[i1] = 1;
    used[i2] = 1;

    const edges: [number, number][] = [
      [i0, i1],
      [i1, i2],
      [i2, i0],
    ];
    for (const [u, v] of edges) {
      const ek = edgeKey(u, v);
      boundaryEdge.set(ek, (boundaryEdge.get(ek) ?? 0) + 1);
    }

    const ax = positions[3 * i0];
    const ay = positions[3 * i0 + 1];
    const az = positions[3 * i0 + 2];
    const bx = positions[3 * i1];
    const by = positions[3 * i1 + 1];
    const bz = positions[3 * i1 + 2];
    const cx = positions[3 * i2];
    const cy = positions[3 * i2 + 1];
    const cz = positions[3 * i2 + 2];

    const e01x = bx - ax;
    const e01y = by - ay;
    const e01z = bz - az;
    const e02x = cx - ax;
    const e02y = cy - ay;
    const e02z = cz - az;
    const e12x = cx - bx;
    const e12y = cy - by;
    const e12z = cz - bz;

    const l01 = Math.hypot(e01x, e01y, e01z);
    const l02 = Math.hypot(e02x, e02y, e02z);
    const l12 = Math.hypot(e12x, e12y, e12z);
    if (l01 <= 1e-12 || l02 <= 1e-12 || l12 <= 1e-12) continue;

    const nx = e01y * e02z - e01z * e02y;
    const ny = e01z * e02x - e01x * e02z;
    const nz = e01x * e02y - e01y * e02x;
    const triArea = 0.5 * Math.hypot(nx, ny, nz);
    const thirdArea = triArea / 3;

    const clampCos = (v: number) => Math.max(-1, Math.min(1, v));
    const a0 = Math.acos(clampCos((e01x * e02x + e01y * e02y + e01z * e02z) / (l01 * l02)));
    const a1 = Math.acos(clampCos((-e01x * e12x - e01y * e12y - e01z * e12z) / (l01 * l12)));
    const a2 = Math.max(0, Math.PI - a0 - a1);

    angleSum[i0] += a0;
    angleSum[i1] += a1;
    angleSum[i2] += a2;
    areaSum[i0] += thirdArea;
    areaSum[i1] += thirdArea;
    areaSum[i2] += thirdArea;
  }

  const isBoundary = new Uint8Array(nVerts);
  for (const [ek, count] of boundaryEdge) {
    if (count === 1) {
      const sep = ek.indexOf(":");
      const u = Number(ek.slice(0, sep));
      const v = Number(ek.slice(sep + 1));
      isBoundary[u] = 1;
      isBoundary[v] = 1;
    }
  }

  const out = new Float32Array(nVerts);
  out.fill(Number.NaN);
  for (let v = 0; v < nVerts; v++) {
    if (used[v] === 0 || areaSum[v] <= 1e-16) continue;
    const targetAngle = isBoundary[v] === 1 ? Math.PI : 2 * Math.PI;
    out[v] = (targetAngle - angleSum[v]) / areaSum[v];
  }
  return out;
}

const TURBO_STOPS: readonly [number, [number, number, number]][] = [
  [0.0, [0.19, 0.07, 0.23]],
  [0.25, [0.16, 0.48, 0.93]],
  [0.5, [0.18, 0.84, 0.45]],
  [0.75, [0.98, 0.72, 0.14]],
  [1.0, [0.48, 0.02, 0.01]],
];

const VIRIDIS_STOPS: readonly [number, [number, number, number]][] = [
  [0.0, [0.27, 0.0, 0.33]],
  [0.25, [0.23, 0.32, 0.55]],
  [0.5, [0.13, 0.57, 0.55]],
  [0.75, [0.37, 0.79, 0.38]],
  [1.0, [0.99, 0.91, 0.14]],
];

const COOLWARM_STOPS: readonly [number, [number, number, number]][] = [
  [0.0, [0.23, 0.3, 0.75]],
  [0.5, [0.87, 0.87, 0.87]],
  [1.0, [0.71, 0.02, 0.15]],
];

/** Evaluates a built-in colormap at scalar `value` over `[lo, hi]` into linear-friendly RGB floats `0..1`. */
export function evaluateSurfaceColormap(
  map: SurfaceColormap,
  value: number,
  lo: number,
  hi: number,
): [number, number, number] {
  if (!Number.isFinite(value)) {
    return [0.5, 0.5, 0.5];
  }
  const span = hi > lo ? hi - lo : 1;
  const t = Math.max(0, Math.min(1, (value - lo) / span));
  if (map === "grayscale") {
    return [t, t, t];
  }
  const stops = map === "viridis" ? VIRIDIS_STOPS : map === "coolwarm" ? COOLWARM_STOPS : TURBO_STOPS;
  for (let i = 1; i < stops.length; i++) {
    const [t1, c1] = stops[i];
    if (t <= t1 || i === stops.length - 1) {
      const [t0, c0] = stops[i - 1];
      const u = t1 > t0 ? (t - t0) / (t1 - t0) : 0;
      return [
        c0[0] + (c1[0] - c0[0]) * u,
        c0[1] + (c1[1] - c0[1]) * u,
        c0[2] + (c1[2] - c0[2]) * u,
      ];
    }
  }
  return [0.5, 0.5, 0.5];
}

/**
 * An overlay vertex's colour: the band's colour for a value inside the band
 * (#251), else the colormap's over `[min, max]`.
 */
export function evaluateOverlayColor(
  overlay: { map: SurfaceColormap; min: number; max: number; band?: OverlayBand | null },
  value: number,
): [number, number, number] {
  const band = overlay.band;
  if (band != null && value >= band.lo && value <= band.hi) {
    return [band.color[0], band.color[1], band.color[2]];
  }
  return evaluateSurfaceColormap(overlay.map, value, overlay.min, overlay.max);
}

/** Computes finite min, max, and mean summary statistics over scalar vertex values. */
export function summarizeFieldValues(values: Float32Array): { min: number; max: number; mean: number; count: number } | null {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  let count = 0;
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) continue;
    if (v < min) min = v;
    if (v > max) max = v;
    sum += v;
    count++;
  }
  if (count === 0) return null;
  return { min, max, mean: sum / count, count };
}

export interface AppliedSurfaceField {
  field: FieldHandle | null;
  mesh: MeshHandle | null;
  values: Float32Array | null;
  summary: { min: number; max: number; mean: number; count: number } | null;
  usesOverlay: boolean;
}

/** Releases a previously created native field or store distance coloring + overlay values. */
export function clearAppliedSurfaceField(
  store: SceneStore,
  app: SurfaceFieldPort,
  prev: { mesh: MeshHandle | null; field: FieldHandle | null },
): void {
  if (prev.field !== null) {
    try {
      store.scene.inspect?.removeField(prev.field);
    } catch {
      // Field or mesh may already have been removed.
    }
  }
  if (prev.mesh !== null) {
    try {
      store.setDisplay(prev.mesh, { coloring: null });
      if (!isWorkerScene(store.scene)) {
        asSyncScene(store.scene).inspect.setColoring(prev.mesh, null);
      }
    } catch {
      // Mesh may have been removed.
    }
  }
  app.setSurfaceFieldValues(null);
}

/**
 * Computes and applies Surface Field Analysis (`distance` | `thickness` | `meanCurvature` | `gaussianCurvature`)
 * identically across synchronous `Scene` and `WorkerScene`.
 */
export async function applySurfaceField(params: {
  store: SceneStore;
  app: SurfaceFieldPort;
  state: SurfaceFieldState;
  autoRange?: boolean;
}): Promise<AppliedSurfaceField> {
  const { store, app, state, autoRange = false } = params;
  if (state.mode === "none" || state.mesh === null) {
    app.setSurfaceFieldValues(null);
    return { field: null, mesh: state.mesh, values: null, summary: null, usesOverlay: false };
  }

  const mesh = state.mesh;
  const maxDist = Math.max(state.maxDistance, 1e-4);
  let lo = state.min;
  let hi = state.max;
  if (!(hi > lo)) {
    hi = lo + 1;
  }

  if (state.mode === "gaussianCurvature") {
    store.setDisplay(mesh, { coloring: null });
    const v = store.scene.views(mesh);
    const values = computeGaussianCurvature(v.positions(), v.indices());
    const summary = summarizeFieldValues(values);
    if (autoRange && summary) {
      lo = summary.min;
      hi = summary.max > summary.min ? summary.max : summary.min + 1;
      app.setSurfaceField({ min: lo, max: hi });
    }
    app.setSurfaceFieldValues({ mesh, values, map: state.map, min: lo, max: hi });
    return { field: null, mesh, values, summary, usesOverlay: true };
  }

  if (state.mode === "distance") {
    if (state.target === null || state.target === mesh) {
      throw new Error("Contact distance mode requires another target mesh");
    }
    app.setSurfaceFieldValues(null);
    if (isWorkerScene(store.scene)) {
      store.setDisplay(mesh, {
        coloring: {
          distanceTo: state.target,
          maxDistance: maxDist,
          map: state.map,
          range: [lo, hi],
        },
      });
      const values = await store.fetchColoringValues(mesh);
      const summary = values ? summarizeFieldValues(values) : null;
      if (autoRange && summary) {
        lo = summary.min;
        hi = summary.max > summary.min ? summary.max : summary.min + 1;
        app.setSurfaceField({ min: lo, max: hi });
        store.setDisplay(mesh, {
          coloring: {
            distanceTo: state.target,
            maxDistance: maxDist,
            map: state.map,
            range: [lo, hi],
          },
        });
      }
      return { field: null, mesh, values, summary, usesOverlay: false };
    }

    const syncScene = asSyncScene(store.scene);
    const field = syncScene.inspect.addDistanceField({
      name: `inspect:distance:${Date.now()}`,
      on: mesh,
      to: state.target,
      maxDistance: maxDist,
    });
    const values = syncScene.inspect.fieldValues(field);
    const summary = summarizeFieldValues(values);
    if (autoRange && summary) {
      lo = summary.min;
      hi = summary.max > summary.min ? summary.max : summary.min + 1;
      app.setSurfaceField({ min: lo, max: hi });
    }
    syncScene.inspect.setColoring(mesh, { field, map: state.map, range: [lo, hi] });
    return { field, mesh, values, summary, usesOverlay: false };
  }

  // "thickness" or "meanCurvature"
  if (!isWorkerScene(store.scene)) {
    app.setSurfaceFieldValues(null);
    const syncScene = asSyncScene(store.scene);
    const name = `inspect:${state.mode}:${Date.now()}`;
    const field =
      state.mode === "thickness"
        ? syncScene.inspect.addThicknessField({ name, on: mesh, maxDistance: maxDist })
        : syncScene.inspect.addCurvatureField({ name, on: mesh });
    const values = syncScene.inspect.fieldValues(field);
    const summary = summarizeFieldValues(values);
    if (autoRange && summary) {
      lo = summary.min;
      hi = summary.max > summary.min ? summary.max : summary.min + 1;
      app.setSurfaceField({ min: lo, max: hi });
    }
    syncScene.inspect.setColoring(mesh, { field, map: state.map, range: [lo, hi] });
    return { field, mesh, values, summary, usesOverlay: false };
  }

  // WorkerScene fallback: evaluate engine Thickness / Curvature via temporary sync Scene and drive client overlay.
  store.setDisplay(mesh, { coloring: null });
  const snap = extractLiveMeshData(store.scene, mesh);
  const { Scene } = await import("fast-mesh-wasm");
  const tmp = new Scene();
  try {
    const tmpMesh = addSnapshot(tmp, snap);
    const field =
      state.mode === "thickness"
        ? tmp.inspect.addThicknessField({ name: "inspect:thickness", on: tmpMesh, maxDistance: maxDist })
        : tmp.inspect.addCurvatureField({ name: "inspect:curvature", on: tmpMesh });
    const rawValues = tmp.inspect.fieldValues(field);
    const values = new Float32Array(snap.sourceVertexSlots);
    values.fill(Number.NaN);
    for (let nv = 0; nv < rawValues.length && nv < snap.compactedToSource.length; nv++) {
      values[snap.compactedToSource[nv]] = rawValues[nv];
    }
    const summary = summarizeFieldValues(values);
    if (autoRange && summary) {
      lo = summary.min;
      hi = summary.max > summary.min ? summary.max : summary.min + 1;
      app.setSurfaceField({ min: lo, max: hi });
    }
    app.setSurfaceFieldValues({ mesh, values, map: state.map, min: lo, max: hi });
    return { field: null, mesh, values, summary, usesOverlay: true };
  } finally {
    tmp.free();
  }
}
