// Pure constants, normalizers, curve/DXF converters, and readout formatters
// shared by inspect commands and UI panels (zero React, Three.js, or DOM).
import type { ContourSlice, FittedPrimitive, PrimitiveKindInput, Vec3 } from "fast-mesh-wasm";
import { type ContourLike, contoursToDxf } from "../../../io/report";
import type { Axis } from "../../../shared/domain/section-math";
import type { SurfaceColormap, SurfaceFieldMode } from "../../../shared/domain/view-types";
import { formatLength, formatPoint, type LengthUnit } from "../../../shared/ux/units";
import type { FieldSummary } from "../../document/editor-document";

export const SURFACE_FIELD_MODES: readonly { id: SurfaceFieldMode; label: string; title: string }[] = [
  { id: "none", label: "Off", title: "Turn off surface field analysis" },
  { id: "distance", label: "Distance", title: "Contact distance field to another mesh" },
  { id: "thickness", label: "Thickness", title: "Wall thickness to opposite surface" },
  { id: "meanCurvature", label: "Mean κ", title: "Signed mean curvature (addCurvatureField)" },
  { id: "gaussianCurvature", label: "Gauss κ", title: "Discrete Gaussian curvature (angle defect / area)" },
];

export const COLORMAPS: readonly { id: SurfaceColormap; label: string; gradient: string }[] = [
  { id: "turbo", label: "Turbo", gradient: "linear-gradient(90deg,#30123b,#287ced,#2ed673,#f9b724,#7a0403)" },
  { id: "viridis", label: "Viridis", gradient: "linear-gradient(90deg,#440154,#3b528b,#21918c,#5ec962,#fde725)" },
  { id: "coolwarm", label: "Coolwarm", gradient: "linear-gradient(90deg,#3b4cc0,#dddddd,#b40426)" },
  { id: "grayscale", label: "Grayscale", gradient: "linear-gradient(90deg,#000000,#ffffff)" },
];

/** A computed field's value statistics, for the readout and the Auto range. */
export type SurfaceFieldSummary = FieldSummary;

export type DatumAxisKey = "posZ" | "negZ" | "posY" | "posX";

export const PRIMITIVE_KINDS: PrimitiveKindInput[] = ["auto", "plane", "sphere", "cylinder", "cone"];

export const DATUM_AXIS_OPTIONS: { id: DatumAxisKey; label: string; vec: Vec3 }[] = [
  { id: "posZ", label: "+Z", vec: [0, 0, 1] },
  { id: "negZ", label: "-Z", vec: [0, 0, -1] },
  { id: "posY", label: "+Y", vec: [0, 1, 0] },
  { id: "posX", label: "+X", vec: [1, 0, 0] },
];

/** A direction with three decimals and no unit, for normals and axes. */
export function formatVec3Unitless(v: readonly [number, number, number]): string {
  return `(${v[0].toFixed(3)}, ${v[1].toFixed(3)}, ${v[2].toFixed(3)})`;
}

/** The fitted primitive's geometry as readout lines: points and lengths in `unit`, directions unitless. */
export function summarizePrimitiveGeometry(primitive: FittedPrimitive, unit: LengthUnit): string[] {
  switch (primitive.kind) {
    case "plane":
      return [
        `Origin: ${formatPoint(primitive.origin, unit)}`,
        `Normal: ${formatVec3Unitless(primitive.normal)}`,
      ];
    case "sphere":
      return [
        `Center: ${formatPoint(primitive.center, unit)}`,
        `Radius: ${formatLength(primitive.radius, unit)}`,
      ];
    case "cylinder":
      return [
        `Origin: ${formatPoint(primitive.axisOrigin, unit)}`,
        `Axis: ${formatVec3Unitless(primitive.axisDir)}`,
        `Radius: ${formatLength(primitive.radius, unit)}`,
        `Height: ${formatLength(primitive.height, unit)}`,
      ];
    case "cone": {
      const deg = ((primitive.halfAngleRad * 180) / Math.PI).toFixed(2);
      return [
        `Apex: ${formatPoint(primitive.apex, unit)}`,
        `Axis: ${formatVec3Unitless(primitive.axisDir)}`,
        `Half-angle: ${deg}°`,
        `Height: ${formatLength(primitive.height, unit)}`,
      ];
    }
  }
}

export type ContourPlaneAxis = Axis | "custom";

/** The last export: its format, text and file name, for the preview. */
export interface ContourExport {
  format: "svg" | "dxf";
  text: string;
  fileName: string;
}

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

/** Converts multi-slice Wave 6 contours into minimal R12 DXF entities. */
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
