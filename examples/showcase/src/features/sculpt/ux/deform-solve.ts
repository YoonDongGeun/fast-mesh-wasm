// The free-form solvers' inputs and outputs (#193): the options of the tool's
// settings, the Kelvinlet loads from the panel's numbers or a pull in the
// viewport, the vertices that the panel holds and pulls, and the one-line report.
import type {
  ArapOptions,
  FreeformProtection,
  FreeformReport,
  KelvinletLoad,
  KelvinletOptions,
  XpbdPinInput,
} from "fast-mesh-wasm";
import type { DeformRig } from "./deform-rig";
import type { DeformSettings, KelvinletKind } from "./deform-settings";
import type { Vec3Tuple } from "./ffd-lattice";

/** What a solve did, in one line. */
export function formatFreeformReport(label: string, report: FreeformReport): string {
  const { verticesMoved, verticesEvaluated, maxDisplacement, selfCollisionContactsResolved: contacts } = report;
  const moved = `${label}: moved ${verticesMoved}/${verticesEvaluated} verts, max disp ${maxDisplacement.toFixed(4)}`;
  return contacts > 0 ? `${moved}, ${contacts} self-collisions resolved` : moved;
}

/** A thrown value's message. */
export function formatError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function arapOptions(
  { weights, iterations }: DeformSettings["arap"],
  { anchors, handles }: Pick<DeformRig, "anchors" | "handles">,
  protect: FreeformProtection | undefined,
): ArapOptions {
  return { anchors: anchors.map((vertex) => ({ vertex })), handles, weights, iterations, protect };
}

export function kelvinletOptions(
  { epsilon, nu, scale, symmetry }: DeformSettings["kelvinlet"],
  center: Vec3Tuple,
  load: KelvinletLoad,
  protect: FreeformProtection | undefined,
): KelvinletOptions {
  return { center, load, epsilon, nu, scale, symmetry, protect };
}

/**
 * The panel's Kelvinlet load of `kind`: `force` is the grab force, the twist
 * torque, or the pinch dipole's diagonal; `magnitude` is the scale's.
 */
export function buildKelvinletLoad(
  kind: KelvinletKind,
  force: Vec3Tuple,
  magnitude: number,
): KelvinletLoad {
  switch (kind) {
    case "grab":
      return { kind: "grab", force };
    case "twist":
      return { kind: "twist", torque: force };
    case "scale":
      return { kind: "scale", magnitude };
    case "pinch":
      return {
        kind: "pinch",
        forceDipole: [
          [force[0], 0, 0],
          [0, force[1], 0],
          [0, 0, force[2]],
        ],
      };
  }
}

/**
 * The Kelvinlet load of `kind` for a viewport pull by `delta`: the twist
 * doubles it, and the scale signs its length by the pull's X + Y.
 */
export function buildKelvinletLoadFromDrag(kind: KelvinletKind, delta: Vec3Tuple): KelvinletLoad {
  switch (kind) {
    case "grab":
      return { kind: "grab", force: delta };
    case "twist":
      return { kind: "twist", torque: [delta[0] * 2, delta[1] * 2, delta[2] * 2] };
    case "scale": {
      const mag = Math.hypot(delta[0], delta[1], delta[2]) * (delta[1] + delta[0] >= 0 ? 1 : -1);
      return { kind: "scale", magnitude: mag };
    }
    case "pinch":
      return {
        kind: "pinch",
        forceDipole: [
          [delta[0], 0, 0],
          [0, delta[1], 0],
          [0, 0, delta[2]],
        ],
      };
  }
}

/** XPBD pins holding each in-range anchor vertex at its current position. */
export function anchorPins(positions: ArrayLike<number>, anchors: readonly number[]): XpbdPinInput[] {
  const pins: XpbdPinInput[] = [];
  for (const v of anchors) {
    const b = v * 3;
    if (b >= 0 && b + 2 < positions.length) {
      pins.push({ vertex: v, target: [positions[b], positions[b + 1], positions[b + 2]] });
    }
  }
  return pins;
}

/**
 * The base band to pin: of `vertices`, every one in the lowest 20% of their Y
 * extent, and the (last) highest one, a handle that stays free. Null for none.
 */
export function bottomBandAnchors(
  positions: ArrayLike<number>,
  vertices: ArrayLike<number>,
): { pinned: number[]; topVertex: number } | null {
  let minY = Infinity;
  let maxY = -Infinity;
  let topVertex = 0;
  for (let k = 0; k < vertices.length; k++) {
    const y = positions[vertices[k] * 3 + 1];
    if (y < minY) minY = y;
    if (y >= maxY) {
      maxY = y;
      topVertex = vertices[k];
    }
  }
  if (!Number.isFinite(minY) || !Number.isFinite(maxY)) return null;
  const cutoff = minY + (maxY - minY) * 0.2;
  const pinned: number[] = [];
  for (let k = 0; k < vertices.length; k++) {
    if (positions[vertices[k] * 3 + 1] <= cutoff) {
      pinned.push(vertices[k]);
    }
  }
  return { pinned, topVertex };
}

/** An ARAP handle's target: `vertex`'s position moved by `delta`. Throws when `vertex` is out of range. */
export function handleTargetFromDelta(positions: ArrayLike<number>, vertex: number, delta: Vec3Tuple): Vec3Tuple {
  const b = vertex * 3;
  if (b < 0 || b + 2 >= positions.length) {
    throw new Error(`Vertex ${vertex} is out of range.`);
  }
  return [positions[b] + delta[0], positions[b + 1] + delta[1], positions[b + 2] + delta[2]];
}
