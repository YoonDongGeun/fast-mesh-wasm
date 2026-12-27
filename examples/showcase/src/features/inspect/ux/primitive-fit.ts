// A shape fitted to a mesh (#234): what may be looked for, the axes it can be
// put on, and how its measures read.
import type { FittedPrimitive, PrimitiveKindInput, Vec3 } from "fast-mesh-wasm";
import { formatLength, formatPoint, type LengthUnit } from "../../../shared/ux/units";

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
