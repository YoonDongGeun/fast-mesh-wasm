// What a ray meets in the scene, through the engine's BVH (async on the Worker):
// a raycast that looks past hidden meshes, and what a hit means in its mesh's
// own coordinates.
import type { MeshHandle, RayHit, RaycastOptions, Scene, Vec3 } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { triangleNormal } from "../../shared/domain/placement-math";

/**
 * The nearest hit on a mesh that is shown and that `accept` takes; `null` for
 * none. The others are not in the way, not even where one lies on it (#229).
 */
export async function raycastVisibleSurface(
  store: Pick<SceneStore, "getSnapshot" | "scene">,
  origin: Readonly<Vec3>,
  direction: Readonly<Vec3>,
  accept: (mesh: MeshHandle) => boolean = () => true,
  options: Pick<RaycastOptions, "cull"> = {},
): Promise<RayHit | null> {
  const meshes = [...store.getSnapshot().meshes]
    .filter(([mesh, state]) => state.desired.visible && accept(mesh))
    .map(([mesh]) => mesh);
  return (store.scene as Scene | WorkerScene).raycast(origin, direction, { ...options, meshes });
}

/** The vertex slot nearest to a hit, of the triangle that was hit. */
export function nearestCorner(
  scene: Pick<Scene | WorkerScene, "views">,
  hit: Pick<RayHit, "mesh" | "triangle" | "barycentric">,
): number {
  const [x, y, z] = localHitPoint(scene, hit);
  const distances = hitCorners(scene, hit).map((corner) => Math.hypot(corner[0] - x, corner[1] - y, corner[2] - z));
  return scene.views(hit.mesh).indices()[3 * hit.triangle + distances.indexOf(Math.min(...distances))];
}

type HitTriangle = Pick<RayHit, "mesh" | "triangle">;

/** The corners of the triangle that was hit, in its mesh's local positions. */
function hitCorners(scene: Pick<Scene | WorkerScene, "views">, { mesh, triangle }: HitTriangle): [Vec3, Vec3, Vec3] {
  const [i, j, k] = scene.views(mesh).indices().subarray(3 * triangle, 3 * triangle + 3);
  const positions = scene.views(mesh).positions();
  const at = (s: number): Vec3 => [positions[3 * s], positions[3 * s + 1], positions[3 * s + 2]];
  return [at(i), at(j), at(k)];
}

/** A hit interpolated in its mesh's local positions. */
export function localHitPoint(
  scene: Pick<Scene | WorkerScene, "views">,
  hit: HitTriangle & Pick<RayHit, "barycentric">,
): Vec3 {
  const [a, b, c] = hitCorners(scene, hit);
  const [u, v, w] = hit.barycentric;
  return [
    u * a[0] + v * b[0] + w * c[0],
    u * a[1] + v * b[1] + w * c[1],
    u * a[2] + v * b[2] + w * c[2],
  ];
}

/** The outward normal of the triangle that was hit, in the frame of `localHitPoint`; `null` for one without an area. */
export function localHitNormal(scene: Pick<Scene | WorkerScene, "views">, hit: HitTriangle): Vec3 | null {
  return triangleNormal(...hitCorners(scene, hit));
}
