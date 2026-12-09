// Pure geometry, falloff, spacing, camera projection, and mesh query math for sculpt strokes.
import type { GrabMethod } from "fast-mesh-wasm";

/**
 * Past this many brush radii between two pointer samples the stroke jumps
 * instead of laying dabs along the way: that is the pointer leaving one part
 * of the surface for another, not a fast move (see `SculptStroke.dab`).
 */
export const TELEPORT_RADII = 8;

/**
 * Dab spacing: 5% of the radius (never zero, so dabs terminate). Close enough
 * that one dab is too small to see on its own, so a stroke grows instead of stepping.
 */
export function dabSpacing(radius: number): number {
  return Math.max(radius * 0.05, 1e-6);
}

/** What one spaced dab applies of the brush's strength: the same bump per distance, in finer steps. */
export const DAB_SHARE = 1 / 3;

/** Whether `at` is at least `spacing` from the last dab: a new dab. */
export function farEnough(
  last: readonly [number, number, number],
  at: readonly [number, number, number],
  spacing: number,
): boolean {
  const dx = at[0] - last[0];
  const dy = at[1] - last[1];
  const dz = at[2] - last[2];
  return dx * dx + dy * dy + dz * dz >= spacing * spacing;
}

/** The unit face normal of the triangle `(a, b, c)` over flat positions. */
export function faceNormal(positions: ArrayLike<number>, a: number, b: number, c: number): [number, number, number] {
  const ux = positions[3 * b] - positions[3 * a];
  const uy = positions[3 * b + 1] - positions[3 * a + 1];
  const uz = positions[3 * b + 2] - positions[3 * a + 2];
  const vx = positions[3 * c] - positions[3 * a];
  const vy = positions[3 * c + 1] - positions[3 * a + 1];
  const vz = positions[3 * c + 2] - positions[3 * a + 2];
  const n: [number, number, number] = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const len = Math.hypot(n[0], n[1], n[2]);
  return len === 0 ? [0, 0, 1] : [n[0] / len, n[1] / len, n[2] / len];
}

/** World units per CSS pixel at `distance` from a perspective camera. */
export function worldPerPixel(distance: number, fovDegrees: number, canvasCssHeight: number): number {
  return (2 * distance * Math.tan((fovDegrees * Math.PI) / 360)) / canvasCssHeight;
}

/** Rotates `v` by the unit quaternion `q` ([x, y, z, w]). */
function rotateByQuat(
  v: readonly [number, number, number],
  q: readonly [number, number, number, number],
): [number, number, number] {
  const [qx, qy, qz, qw] = q;
  // t = 2 * cross(q.xyz, v); v + qw * t + cross(q.xyz, t).
  const tx = 2 * (qy * v[2] - qz * v[1]);
  const ty = 2 * (qz * v[0] - qx * v[2]);
  const tz = 2 * (qx * v[1] - qy * v[0]);
  return [
    v[0] + qw * tx + (qy * tz - qz * ty),
    v[1] + qw * ty + (qz * tx - qx * tz),
    v[2] + qw * tz + (qx * ty - qy * tx),
  ];
}

/**
 * A grab dab's drag vector in the mesh's local frame: the screen delta
 * (`pixelDx`, `pixelDy`, y down) at `wpp` world units per pixel, along the
 * camera's `camRight`/`camUp`, carried by `meshQuatConj` (the conjugate of
 * the mesh's world quaternion) and taken out of `meshScale` (its world scale),
 * so that the surface follows the pointer.
 */
export function grabLocalDelta(
  pixelDx: number,
  pixelDy: number,
  wpp: number,
  camRight: readonly [number, number, number],
  camUp: readonly [number, number, number],
  meshQuatConj: readonly [number, number, number, number],
  meshScale: readonly [number, number, number] = [1, 1, 1],
): [number, number, number] {
  const sx = pixelDx * wpp;
  const sy = -pixelDy * wpp;
  const world: [number, number, number] = [
    camRight[0] * sx + camUp[0] * sy,
    camRight[1] * sx + camUp[1] * sy,
    camRight[2] * sx + camUp[2] * sy,
  ];
  const local = rotateByQuat(world, meshQuatConj);
  return [local[0] / meshScale[0], local[1] / meshScale[1], local[2] / meshScale[2]];
}

/** The falloff weight at normalized distance `t`, as the engine's brushes compute it. */
export function falloffWeight(falloff: "linear" | "smooth", t: number): number {
  if (!(t < 1)) {
    return 0;
  }
  const s = 1 - t;
  return falloff === "linear" ? s : s * s * (3 - 2 * s);
}

/**
 * The most a grab may stretch the surface along its drag: its displacement grows
 * by at most this much per unit of distance. Under 1, points moving along the drag
 * cannot pass each other, so the surface cannot fold over itself.
 */
export const GRAB_MAX_STRETCH = 0.8;

/** The steepest slope of each falloff over the normalized distance. */
export const FALLOFF_SLOPE = { linear: 1, smooth: 1.5 } as const;

/**
 * O(1) upper bound on a fold-safe adaptive grab's influence radius (matching
 * `grab_widest_reach` in `fast-mesh-ops`), for the cursor ring and live-split
 * bounds without scanning mesh vertices on the main thread (#197).
 */
export function widestGrabReach(
  radius: number,
  falloff: "linear" | "smooth",
  method: GrabMethod,
  strength: number,
  drag: readonly [number, number, number],
): number {
  const slope = method === "kelvinlet" ? 1.75 : FALLOFF_SLOPE[falloff];
  const len = Math.abs(strength) * Math.hypot(drag[0], drag[1], drag[2]);
  return Math.max(radius, (slope * len) / GRAB_MAX_STRETCH);
}

/** Which slots a live triangle uses (a removed triangle reads `0, 0, 0`). */
export function liveSlots(indices: ArrayLike<number>, slots: number): Uint8Array {
  const used = new Uint8Array(slots);
  for (let t = 0; t + 2 < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    used[a] = 1;
    used[b] = 1;
    used[c] = 1;
  }
  return used;
}

/**
 * The mean live-edge length over flat positions and a triangle index: each
 * undirected edge once, zero-length (dead-slot) and non-finite edges
 * skipped. `null` when no edge survives. A sculpt session anchors its
 * remeshes to this (taken when the brush arms), so repeated strokes converge
 * back to the armed density instead of ratcheting ever finer.
 */
export function meanEdgeLength(positions: ArrayLike<number>, indices: ArrayLike<number>): number | null {
  const seen = new Set<number>();
  let sum = 0;
  let count = 0;
  const edge = (a: number, b: number) => {
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const key = lo * 4294967296 + hi;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    const dx = positions[3 * a] - positions[3 * b];
    const dy = positions[3 * a + 1] - positions[3 * b + 1];
    const dz = positions[3 * a + 2] - positions[3 * b + 2];
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (!(len > 0) || !Number.isFinite(len)) {
      return;
    }
    sum += len;
    count++;
  };
  for (let t = 0; t + 2 < indices.length; t += 3) {
    edge(indices[t], indices[t + 1]);
    edge(indices[t + 1], indices[t + 2]);
    edge(indices[t + 2], indices[t]);
  }
  return count === 0 ? null : sum / count;
}

/** Interpolates a raycast hit over flat local positions by its barycentric weights. */
export function interpolateHit(
  positions: ArrayLike<number>,
  corners: ArrayLike<number>,
  barycentric: readonly [number, number, number],
): [number, number, number] {
  const [u, v, w] = barycentric;
  const at = (s: number): readonly [number, number, number] => [
    positions[3 * s],
    positions[3 * s + 1],
    positions[3 * s + 2],
  ];
  const [a, b, c] = [at(corners[0]), at(corners[1]), at(corners[2])];
  return [u * a[0] + v * b[0] + w * c[0], u * a[1] + v * b[1] + w * c[1], u * a[2] + v * b[2] + w * c[2]];
}
