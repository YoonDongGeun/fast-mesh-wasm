// How far the pointer pulls what it took hold of.
import type { Vec3 } from "fast-mesh-wasm";
import type { CameraPose, PointerRay, PointerSample } from "fast-mesh-wasm/editor";
import { Matrix3, Matrix4, Plane, Quaternion, Ray, Vector3 } from "three";
import type { Vec3Tuple } from "./ffd-lattice";
import { grabLocalDelta, worldPerPixel } from "./sculpt-math";

/**
 * Follows a pointer that took hold of `at`, a point of the world, with the ray
 * `press`: in the plane through that point that faces the way the camera looks.
 * Says how far it has gone, in the coordinates of the mesh that `toWorld` is
 * the matrix of; `null` where it does not meet the plane.
 */
export function pointerPull(
  toWorld: ArrayLike<number>,
  at: Readonly<Vec3>,
  facing: Readonly<Vec3>,
  press: PointerRay,
): (ray: PointerRay) => Vec3Tuple | null {
  const plane = new Plane().setFromNormalAndCoplanarPoint(new Vector3(...facing), new Vector3(...at));
  const toLocal = new Matrix3().setFromMatrix4(new Matrix4().fromArray(toWorld)).invert();
  const onPlane = ({ origin, direction }: PointerRay) =>
    new Ray(new Vector3(...origin), new Vector3(...direction)).intersectPlane(plane, new Vector3());
  const from = onPlane(press);
  return (ray) => {
    const to = onPlane(ray);
    return from === null || to === null ? null : to.sub(from).applyMatrix3(toLocal).toArray();
  };
}

/** The angle of view that a camera without one is taken to have. */
const FOV_OF_PARALLEL = 45;

/**
 * The same for a brush that holds the surface at `from`, in the mesh's own
 * coordinates, and moves it with every event: by the pixels gone since `press`,
 * at the scale of the view at that distance. `null` while there is no view.
 */
export function pixelPull(
  camera: CameraPose | null,
  toWorld: ArrayLike<number>,
  from: Readonly<Vec3>,
  press: PointerSample,
  now: PointerSample,
): Vec3 | null {
  if (camera === null) {
    return null;
  }
  const height = now.viewportRect?.height ?? 0;
  const matrix = new Matrix4().fromArray(toWorld);
  const distance = new Vector3(...from).applyMatrix4(matrix).distanceTo(new Vector3(...camera.position));
  if (!(distance > 0) || !(height > 0)) {
    return null;
  }
  const turn = new Quaternion();
  const scale = new Vector3();
  matrix.decompose(new Vector3(), turn, scale);
  return grabLocalDelta(
    now.clientX - press.clientX,
    now.clientY - press.clientY,
    worldPerPixel(distance, camera.fov ?? FOV_OF_PARALLEL, height),
    [...camera.right],
    [...camera.up],
    turn.invert().toArray() as [number, number, number, number],
    scale.toArray(),
  );
}
