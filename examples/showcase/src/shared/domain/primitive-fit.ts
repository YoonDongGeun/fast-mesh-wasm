// A primitive that was fitted to a mesh (#234) goes where the mesh goes.
import type { FittedPrimitive, FittedPrimitiveReport, MeshHandle, Vec3 } from "fast-mesh-wasm";
import { invertAffine, sameMatrix, sub, worldPoint } from "./placement-math";

/** What was fitted to a mesh, in world coordinates, and the mesh's world matrix that it goes with. */
export interface PrimitiveFit {
  readonly mesh: MeshHandle;
  readonly report: FittedPrimitiveReport;
  readonly matrix: ArrayLike<number>;
}

/** The fit when its mesh has the world matrix `matrix`: turned and moved with it, its size as it was. */
export function fitAt(fit: PrimitiveFit, matrix: ArrayLike<number>): PrimitiveFit {
  if (sameMatrix(fit.matrix, matrix)) {
    return fit;
  }
  const back = invertAffine(fit.matrix);
  const move = (point: Vec3): Vec3 => worldPoint(matrix, ...worldPoint(back, ...point));
  const origin = move([0, 0, 0]);
  const turn = (direction: Vec3): Vec3 => sub(move(direction), origin);
  return { ...fit, matrix, report: { ...fit.report, primitive: carried(fit.report.primitive, move, turn) } };
}

function carried(primitive: FittedPrimitive, move: (point: Vec3) => Vec3, turn: (direction: Vec3) => Vec3) {
  switch (primitive.kind) {
    case "plane":
      return { ...primitive, origin: move(primitive.origin), normal: turn(primitive.normal) };
    case "sphere":
      return { ...primitive, center: move(primitive.center) };
    case "cylinder":
      return { ...primitive, axisOrigin: move(primitive.axisOrigin), axisDir: turn(primitive.axisDir) };
    case "cone":
      return { ...primitive, apex: move(primitive.apex), axisDir: turn(primitive.axisDir) };
  }
}
