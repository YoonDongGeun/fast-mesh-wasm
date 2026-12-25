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

/**
 * The most a grab may stretch the surface along its drag: its displacement grows
 * by at most this much per unit of distance. Under 1, points moving along the drag
 * cannot pass each other, so the surface cannot fold over itself.
 */
const GRAB_MAX_STRETCH = 0.8;

/** The steepest slope of each falloff over the normalized distance. */
const FALLOFF_SLOPE = { linear: 1, smooth: 1.5 } as const;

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

/** Where a brush's cursor marks which way the surface goes: along the normal, as a share of the radius. */
export const NORMAL_MARKER = 0.6;

/** Eases the last normal toward `next`, so the disc does not snap at every triangle of a coarse mesh. */
export function easeNormal(
  last: readonly [number, number, number] | null,
  next: readonly [number, number, number],
  share = 0.35,
): [number, number, number] {
  if (last === null) {
    return [next[0], next[1], next[2]];
  }
  const x = last[0] + (next[0] - last[0]) * share;
  const y = last[1] + (next[1] - last[1]) * share;
  const z = last[2] + (next[2] - last[2]) * share;
  const length = Math.hypot(x, y, z);
  return length === 0 ? [next[0], next[1], next[2]] : [x / length, y / length, z / length];
}
