// How far the pointer pulls what it took hold of.
import type { Vec3 } from "fast-mesh-wasm";
import type { PointerRay } from "fast-mesh-wasm/editor";
import { Matrix3, Matrix4, Plane, Ray, Vector3 } from "three";
import type { Vec3Tuple } from "./ffd-lattice";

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
