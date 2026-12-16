// Pure plane/curve/angle geometry helpers shared between inspection and polylines.
import type { Vec3 } from "./vec3";

/** Cardinal section axis. */
export type Axis = "x" | "y" | "z";

/** Outward world normal for each cardinal section axis. */
export const AXIS_NORMAL: Record<Axis, [number, number, number]> = {
  x: [1, 0, 0],
  y: [0, 1, 0],
  z: [0, 0, 1],
};

/** A clicked surface point, snapped to a mesh's nearest vertex. */
export interface SurfacePick {
  /** The vertex slot. */
  slot: number;
  /** The vertex in world coordinates. */
  point: Vec3;
}

/** The surface path between two consecutive path points. */
export interface PathLeg {
  /** World points from the leg's start to its end, `x, y, z` each. */
  positions: Float64Array;
  /** The outward world normal of the face under each point (unit, `x, y, z` each), to draw just off the surface. */
  normals: Float32Array;
  /** The leg's world length. */
  length: number;
}

/** A path on one mesh: its clicked points and the legs between them. */
export interface SurfacePath {
  points: readonly SurfacePick[];
  /** `legs[i]` joins `points[i]` to `points[i + 1]`; a closed path's last leg joins the last point to the first. */
  legs: readonly PathLeg[];
  closed: boolean;
}

/**
 * The closed path as the trim curve: every leg's points in order, the
 * point shared by two legs once, and without the repeated first point.
 */
export function pathCurve(path: SurfacePath): Vec3[] {
  const out: Vec3[] = [];
  const same = (a: Vec3, b: Vec3) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
  for (const leg of path.legs) {
    const p = leg.positions;
    for (let i = 0; i + 2 < p.length; i += 3) {
      const v: Vec3 = [p[i], p[i + 1], p[i + 2]];
      if (out.length === 0 || !same(out[out.length - 1], v)) {
        out.push(v);
      }
    }
  }
  if (path.closed && out.length > 1 && same(out[0], out[out.length - 1])) {
    out.pop();
  }
  return out;
}

/**
 * The angle at `vertex` between the arms to `a` and `c`, in degrees (0 to
 * 180), `null` when an arm has no length. `atan2` of the cross and dot
 * products stays exact near 0° and 180°, where `acos` loses digits.
 */
export function angleDegrees(a: readonly number[], vertex: readonly number[], c: readonly number[]): number | null {
  const ux = a[0] - vertex[0];
  const uy = a[1] - vertex[1];
  const uz = a[2] - vertex[2];
  const vx = c[0] - vertex[0];
  const vy = c[1] - vertex[1];
  const vz = c[2] - vertex[2];
  if (Math.hypot(ux, uy, uz) === 0 || Math.hypot(vx, vy, vz) === 0) {
    return null;
  }
  const cx = uy * vz - uz * vy;
  const cy = uz * vx - ux * vz;
  const cz = ux * vy - uy * vx;
  const dot = ux * vx + uy * vy + uz * vz;
  return (Math.atan2(Math.hypot(cx, cy, cz), dot) * 180) / Math.PI;
}
