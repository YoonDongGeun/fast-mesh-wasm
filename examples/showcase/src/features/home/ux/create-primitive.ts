// The Create dialog's behaviour (#259): the shapes' parameters (create-shapes.ts,
// lengths in millimetres, resolutions as counts) with defaults scaled to the
// scene, the shape they describe for the engine's
// `generatePrimitive`, their checks and triangle count, the default name,
// where the generator runs, and adding the result as one undo step.
//
// Generation runs where the engine does: in the Worker scene's Worker
// (`WorkerScene.generatePrimitive`, so the page loads no wasm of its own),
// or on the main thread with `?local` (the module is initialised already).
//
// Adding: the mesh is added at the chosen centre, with the rotation baked
// into the positions, as one undo step: undo removes it (and its row) and
// redo brings it back.
import type { PrimitiveShape, PrimitiveShapeKind } from "fast-mesh-wasm";
import {
  addPrimitive,
  type CreatePlacement,
  defaultBaseSize,
  generateShape,
  landed,
  MAX_CREATE_TRIANGLES,
  niceSize,
  placePositions,
  PREVIEW_DEBOUNCE_MS,
  uniqueName,
} from "../../../engine/ops/create-mesh";
import { CREATE_SHAPES, type ShapeSpec, ZERO_OK } from "./create-shapes";

export {
  addPrimitive,
  type CreatePlacement,
  defaultBaseSize,
  generateShape,
  landed,
  MAX_CREATE_TRIANGLES,
  niceSize,
  placePositions,
  PREVIEW_DEBOUNCE_MS,
  uniqueName,
};
export { CREATE_SHAPES, type ParamSpec, type ShapeSpec } from "./create-shapes";

/** The spec of `kind`. */
export function shapeSpec(kind: PrimitiveShapeKind): ShapeSpec {
  const spec = CREATE_SHAPES.find((s) => s.kind === kind);
  if (spec === undefined) {
    throw new Error(`no shape ${kind}`);
  }
  return spec;
}

/** One shape's parameter values, by spec key: millimetres and counts. */
export type ShapeParams = Readonly<Record<string, number>>;

/** The default values of `kind` at base size `size` (millimetres). */
export function defaultParams(kind: PrimitiveShapeKind, size: number): ShapeParams {
  const out: Record<string, number> = {};
  for (const p of shapeSpec(kind).params) {
    out[p.key] = p.type === "length" ? p.value * size : p.value;
  }
  return out;
}

/** The engine shape `params` describe (lengths in millimetres, the app's world unit). */
export function toShape(kind: PrimitiveShapeKind, params: ShapeParams): PrimitiveShape {
  const p = params;
  switch (kind) {
    case "box":
      return { kind, size: [p.sizeX, p.sizeY, p.sizeZ], segments: [p.segX, p.segY, p.segZ] };
    case "plane":
      return { kind, size: [p.width, p.depth], segments: [p.segX, p.segZ] };
    case "cylinder":
      return { kind, radius: p.radius, height: p.height, segments: p.segments, rings: p.rings, capRings: p.capRings };
    case "cone":
      return {
        kind,
        radius: p.radius,
        topRadius: p.topRadius,
        height: p.height,
        segments: p.segments,
        rings: p.rings,
        capRings: p.capRings,
      };
    case "uvSphere":
      return { kind, radius: p.radius, segments: p.segments, rings: p.rings };
    case "icosphere":
      return { kind, radius: p.radius, subdivisions: p.subdivisions };
    case "torus":
      return {
        kind,
        majorRadius: p.majorRadius,
        minorRadius: p.minorRadius,
        segments: p.segments,
        tubeSegments: p.tubeSegments,
      };
    case "arrow":
      return {
        kind,
        length: p.length,
        shaftRadius: p.shaftRadius,
        headRadius: p.headRadius,
        headLength: p.headLength,
        segments: p.segments,
      };
    case "prism":
      return { kind, sides: p.sides, radius: p.radius, height: p.height };
  }
}

/** The triangles `params` make, as the engine builds them (without building them). */
export function estimateTriangles(kind: PrimitiveShapeKind, p: ShapeParams): number {
  // A shape of revolution: a ring per profile point off the axis, and
  // 2 · sides triangles per ring (the bands between them and the fans at
  // the poles).
  const lathe = (sides: number, rings: number) => 2 * sides * rings;
  switch (kind) {
    case "box":
      return 4 * (p.segX * p.segY + p.segY * p.segZ + p.segZ * p.segX);
    case "plane":
      return 2 * p.segX * p.segZ;
    case "cylinder":
      return lathe(p.segments, p.rings - 1 + 2 * p.capRings);
    case "cone":
      return lathe(p.segments, p.rings - 1 + (p.radius > 0 ? p.capRings : 0) + (p.topRadius > 0 ? p.capRings : 0));
    case "uvSphere":
      return lathe(p.segments, p.rings - 1);
    case "icosphere":
      return 20 * 4 ** p.subdivisions;
    case "torus":
      return lathe(p.segments, p.tubeSegments);
    case "arrow":
      // Tail rim, shaft top, head rim.
      return lathe(p.segments, 3);
    case "prism":
      return lathe(p.sides, 2);
  }
}

/**
 * Why `params` cannot be created, in words, or `null` when they can: each
 * value in range, the shape's own rules (a torus tube inside its ring, an
 * arrow head wider than its shaft), and at most {@link MAX_CREATE_TRIANGLES}.
 */
export function paramsProblem(kind: PrimitiveShapeKind, p: ShapeParams): string | null {
  for (const spec of shapeSpec(kind).params) {
    const v = p[spec.key];
    if (typeof v !== "number" || !Number.isFinite(v)) {
      return `${spec.label} must be a number.`;
    }
    if (spec.type === "length") {
      if (spec.min === ZERO_OK ? v < 0 : v <= 0) {
        return `${spec.label} must be ${spec.min === ZERO_OK ? "zero or more" : "above zero"}.`;
      }
    } else if (!Number.isInteger(v) || v < spec.min || v > (spec.max ?? Infinity)) {
      return `${spec.label} must be a whole number from ${spec.min} to ${spec.max}.`;
    }
  }
  if (kind === "cone" && p.radius === 0 && p.topRadius === 0) {
    return "A cone needs a base or a top radius above zero.";
  }
  if (kind === "torus" && p.minorRadius >= p.majorRadius) {
    return "The tube radius must be below the ring radius.";
  }
  if (kind === "arrow" && p.headRadius <= p.shaftRadius) {
    return "The head radius must be above the shaft radius.";
  }
  if (kind === "arrow" && p.headLength >= p.length) {
    return "The head length must be below the length.";
  }
  const triangles = estimateTriangles(kind, p);
  if (triangles > MAX_CREATE_TRIANGLES) {
    return `${triangles.toLocaleString("en")} triangles: at most ${MAX_CREATE_TRIANGLES.toLocaleString("en")}.`;
  }
  return null;
}
