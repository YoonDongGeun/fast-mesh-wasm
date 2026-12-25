// Where the deform tool's markers go and how big they are (#193), in the mesh's
// own coordinates: the cage's control points and wires, and the vertices that
// are held or pulled.
import type { FfdLatticeData } from "fast-mesh-wasm";
import type { DeformRig } from "./deform-rig";
import type { Vec3Tuple } from "./ffd-lattice";

/** The radius of the ball on a control point, by the size of its cage. */
export function controlPointRadius({ frame }: Pick<FfdLatticeData, "frame">): number {
  return Math.max(0.015, Math.max(...frame.halfExtents, 0.25) * 0.045);
}

/** Whether a control point is not where the cage had it at first. */
export function isDisplaced({ offsets }: Pick<FfdLatticeData, "offsets">, point: number): boolean {
  return offsets.subarray(3 * point, 3 * point + 3).some((c) => Math.abs(c) > 1e-6);
}

/** The radius of the balls on the vertices of a mesh, by its extent along x. */
export function markerRadius(extent: number): number {
  return Math.max(0.015, Math.max(0.2, extent) * 0.025);
}

const pointAt = (positions: ArrayLike<number>, vertex: number): Vec3Tuple | null =>
  vertex >= 0 && 3 * vertex + 2 < positions.length
    ? [positions[3 * vertex], positions[3 * vertex + 1], positions[3 * vertex + 2]]
    : null;

/** Where the held vertices are; a number that is no vertex has no place. */
export function anchorPoints(positions: ArrayLike<number>, anchors: DeformRig["anchors"]): Vec3Tuple[] {
  return anchors.flatMap((vertex) => {
    const at = pointAt(positions, vertex);
    return at === null ? [] : [at];
  });
}

/** From where to where the pulled vertices go. */
export function handlePairs(
  positions: ArrayLike<number>,
  handles: DeformRig["handles"],
): { readonly from: Vec3Tuple; readonly to: Vec3Tuple }[] {
  return handles.flatMap(({ vertex, target }) => {
    const from = pointAt(positions, vertex);
    return from === null ? [] : [{ from, to: target }];
  });
}
