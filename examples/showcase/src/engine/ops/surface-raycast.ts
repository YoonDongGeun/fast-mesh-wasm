// What a ray meets in the scene, through the engine's BVH (async on the Worker):
// a raycast that looks past hidden meshes, and what a hit means in its mesh's
// own coordinates.
import type { MeshHandle, RayHit, RaycastOptions, Scene, Vec3 } from "fast-mesh-wasm";
import type { WorkerScene } from "fast-mesh-wasm/worker";

/** The nearest hit on a mesh that `accept` takes: the others never hide it (#229). `null` for none. */
export async function raycastVisibleSurface(
  scene: Scene | WorkerScene,
  origin: Readonly<Vec3>,
  direction: Readonly<Vec3>,
  accept: (mesh: MeshHandle) => boolean,
  options: Pick<RaycastOptions, "cull"> = {},
): Promise<RayHit | null> {
  let minDistance = 0;
  for (let attempt = 0; attempt < 6; attempt++) {
    const hit = await scene.raycast(origin, direction, minDistance > 0 ? { ...options, minDistance } : options);
    if (hit === null || accept(hit.mesh)) {
      return hit;
    }
    minDistance = hit.distance + 1e-4;
  }
  return null;
}

/** The vertex slot nearest to a hit: the hit triangle's corner with the largest barycentric weight. */
export function nearestCorner(
  scene: Pick<Scene | WorkerScene, "views">,
  hit: Pick<RayHit, "mesh" | "triangle" | "barycentric">,
): number {
  const corners = scene.views(hit.mesh).indices().subarray(3 * hit.triangle, 3 * hit.triangle + 3);
  const [u, v, w] = hit.barycentric;
  const k = u >= v && u >= w ? 0 : v >= w ? 1 : 2;
  return corners[k];
}

/** A hit interpolated in its mesh's local positions, the frame a brush center is in. */
export function localHitPoint(
  scene: Pick<Scene | WorkerScene, "views">,
  hit: Pick<RayHit, "mesh" | "triangle" | "barycentric">,
): readonly [number, number, number] {
  const corners = scene.views(hit.mesh).indices().subarray(3 * hit.triangle, 3 * hit.triangle + 3);
  const positions = scene.views(hit.mesh).positions();
  const [u, v, w] = hit.barycentric;
  const at = (s: number): readonly [number, number, number] => [
    positions[3 * s],
    positions[3 * s + 1],
    positions[3 * s + 2],
  ];
  const [a, b, c] = [at(corners[0]), at(corners[1]), at(corners[2])];
  return [
    u * a[0] + v * b[0] + w * c[0],
    u * a[1] + v * b[1] + w * c[1],
    u * a[2] + v * b[2] + w * c[2],
  ];
}
