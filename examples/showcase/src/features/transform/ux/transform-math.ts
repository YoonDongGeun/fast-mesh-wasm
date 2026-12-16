// Pure transform & mesh-local scaling math for TransformPanel and Scale gizmo mode (#195).
// The panel and the gizmo set a placement's rotation and translation and keep its scale; their
// scaling updates local vertex positions via `store.edit` (`setPositions`) so every scale
// operation integrates cleanly with undo/redo.
import type { Placement, PlacementInput } from "fast-mesh-wasm";
import * as THREE from "three";
export {
  applyMeshScale,
  buildScaledWorldPositions,
  computeLocalExtents,
  liveVertexIds,
  scaleFactor,
} from "../../../shared/domain/transform-math";

export interface TransformValues {
  position: [number, number, number];
  rotationDeg: [number, number, number];
}

/** Converts a row-major 3x3 rotation matrix to Euler XYZ angles in degrees. */
export function mat3ToEulerDeg(rotation: readonly number[]): [number, number, number] {
  const m = new THREE.Matrix4().set(
    rotation[0],
    rotation[1],
    rotation[2],
    0,
    rotation[3],
    rotation[4],
    rotation[5],
    0,
    rotation[6],
    rotation[7],
    rotation[8],
    0,
    0,
    0,
    0,
    1,
  );
  const euler = new THREE.Euler().setFromRotationMatrix(m, "XYZ");
  return [
    THREE.MathUtils.radToDeg(euler.x),
    THREE.MathUtils.radToDeg(euler.y),
    THREE.MathUtils.radToDeg(euler.z),
  ];
}

/** Converts Euler XYZ angles in degrees to a row-major 3x3 proper rotation matrix. */
export function eulerDegToMat3(deg: readonly [number, number, number]): [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
] {
  const euler = new THREE.Euler(
    THREE.MathUtils.degToRad(deg[0]),
    THREE.MathUtils.degToRad(deg[1]),
    THREE.MathUtils.degToRad(deg[2]),
    "XYZ",
  );
  const m = new THREE.Matrix4().makeRotationFromEuler(euler);
  const e = m.elements; // column-major
  return [e[0], e[4], e[8], e[1], e[5], e[9], e[2], e[6], e[10]];
}

/** Reads position and Euler XYZ degrees from a Scene Placement. */
export function placementToValues(placement: Placement): TransformValues {
  return {
    position: [placement.translation[0], placement.translation[1], placement.translation[2]],
    rotationDeg: mat3ToEulerDeg(placement.rotation),
  };
}

/** Builds a PlacementInput from world translation and Euler XYZ degrees, with the scale of `placement` if it has one. */
export function valuesToPlacement(values: TransformValues, placement?: Pick<Placement, "scale">): PlacementInput {
  const scale = placement?.scale;
  return {
    translation: [values.position[0], values.position[1], values.position[2]],
    rotation: eulerDegToMat3(values.rotationDeg),
    ...(scale === undefined ? {} : { scale: [scale[0], scale[1], scale[2]] }),
  };
}
