// Slices through a mesh (#234): which way their planes face, and their loops as
// curves, as a drawing and in sum.
import type { ContourSlice, Vec3 } from "fast-mesh-wasm";
import { type ContourLike, contoursToDxf } from "../../../io/report";
import type { Axis } from "../../../shared/domain/section-math";

export type ContourPlaneAxis = Axis | "custom";

/** The unit vector along `v`, or +Z when `v` is zero or not finite. */
export function normalizeNormalVec(v: readonly [number, number, number]): [number, number, number] {
  const len = Math.hypot(v[0], v[1], v[2]);
  if (!Number.isFinite(len) || len < 1e-8) {
    return [0, 0, 1];
  }
  return [v[0] / len, v[1] / len, v[2] / len];
}

/** Every loop of the slices, in order, as world curves (in `f64`, which keeps those of a far mesh exact). */
export function sliceCurves(slices: readonly ContourSlice[]): ContourLike[] {
  return slices.flatMap((slice) =>
    slice.loops.map((loop) => ({ points: loop.points3d64 ?? loop.points3d, closed: loop.closed })),
  );
}

/** Converts multi-slice contours into minimal R12 DXF entities. */
export function exportContourSlicesDxf(slices: readonly ContourSlice[]): string {
  const origin: Vec3 = slices[0]?.planeOrigin ?? [0, 0, 0];
  const normal: Vec3 = slices[0]?.planeNormal ?? [0, 0, 1];
  return contoursToDxf(sliceCurves(slices), origin, normal);
}

/** The slices' loop count, perimeter and area summed (all zero without slices). */
export function contourSliceTotals(slices: readonly ContourSlice[] | null): {
  loops: number;
  perimeter: number;
  area: number;
} {
  const totalLoops = slices === null ? 0 : slices.reduce((sum, s) => sum + s.loops.length, 0);
  const totalPerimeter = slices === null ? 0 : slices.reduce((sum, s) => sum + s.totalPerimeter, 0);
  const totalArea = slices === null ? 0 : slices.reduce((sum, s) => sum + s.totalArea, 0);
  return { loops: totalLoops, perimeter: totalPerimeter, area: totalArea };
}
