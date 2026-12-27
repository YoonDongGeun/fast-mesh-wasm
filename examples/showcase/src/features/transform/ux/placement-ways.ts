// The ways to place a mesh by points clicked on it (#256): Lay flat takes a face,
// Align to axis two points or a face, 3-2-1 six points (three on the primary
// plane, two along the secondary direction, one for the origin). Each says what
// to click, and where the mesh goes for it.
import type { PlacementInput, Vec3 } from "fast-mesh-wasm";
import type { SubToolOf } from "../../../editor-core/tool-catalog";
import {
  alignToAxis,
  datumAlign,
  layFlat,
  type PlacedMesh,
  type SignedAxis,
  sub,
  type UpAxis,
} from "../../../shared/domain/placement-math";

export type PlacementWayId = SubToolOf<"placement">;

/** A clicked point of the mesh, with the outward normal of its face. */
export interface Spot {
  readonly point: Readonly<Vec3>;
  readonly normal: Readonly<Vec3>;
}

export interface PlacementAxes {
  /** Which way is up from the floor (Lay flat and 3-2-1). */
  readonly up: UpAxis;
  /** What a direction turns onto (Align to axis). */
  readonly target: SignedAxis;
}

export interface PlacementWay {
  /** Its row in the History. */
  readonly label: string;
  /** What each click is for: the points of one group share a colour. */
  readonly groups: readonly number[];
  /** What to click after `done` clicks. */
  readonly prompt: (done: number, axes: PlacementAxes) => string;
  /** Where the mesh goes for spots in the world. Throws if they do not say. */
  readonly place: (mesh: PlacedMesh, spots: readonly Spot[], axes: PlacementAxes) => PlacementInput;
  /** What was done. */
  readonly report: (axes: PlacementAxes) => string;
}

export const PLACEMENT_WAYS: Readonly<Record<PlacementWayId, PlacementWay>> = {
  layFlat: {
    label: "Lay Flat",
    groups: [0],
    prompt: () => "Click the face to lay the mesh on",
    place: (mesh, [face], { up }) => layFlat(mesh, face.normal, up),
    report: ({ up }) => `Rests on ${up.toUpperCase()} = 0`,
  },
  alignPoints: {
    label: "Align to Axis",
    groups: [0, 0],
    prompt: (done, { target }) =>
      `Click point ${done + 1} of 2: the direction from the first to the second turns onto ${target.toUpperCase()}`,
    place: (mesh, [from, to], { target }) => alignToAxis(mesh, sub(to.point, from.point), target),
    report: ({ target }) => `The direction is along ${target.toUpperCase()}`,
  },
  alignFace: {
    label: "Align to Axis",
    groups: [0],
    prompt: (_done, { target }) => `Click a face: its normal turns onto ${target.toUpperCase()}`,
    place: (mesh, [face], { target }) => alignToAxis(mesh, face.normal, target),
    report: ({ target }) => `The face's normal is along ${target.toUpperCase()}`,
  },
  datum321: {
    label: "3-2-1 Alignment",
    groups: [0, 0, 0, 1, 1, 2],
    prompt: (done) =>
      done < 3
        ? `Primary plane: click point ${done + 1} of 3`
        : done < 5
          ? `Secondary direction: click point ${done - 2} of 2`
          : "Origin: click the last point",
    place: (mesh, spots, { up }) => {
      const [a, b, c, from, to, origin] = spots.map((spot) => spot.point);
      return datumAlign(mesh, { plane: [a, b, c], line: [from, to], origin }, up);
    },
    report: () => "The datum is at the origin",
  },
};
