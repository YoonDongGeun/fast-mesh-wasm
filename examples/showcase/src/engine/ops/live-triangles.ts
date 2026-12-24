// How many triangles a mesh has. One that was removed keeps its slot in the
// index buffer, as (0, 0, 0): the buffer's length says less than it seems to.
import type { MeshHandle, SceneLike } from "fast-mesh-wasm";

export function countLiveTriangles(indices: ArrayLike<number>): number {
  let live = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== 0 || indices[k + 1] !== 0 || indices[k + 2] !== 0) {
      live++;
    }
  }
  return live;
}

export function trianglesOf(scene: Pick<SceneLike, "views">, mesh: MeshHandle): number {
  return countLiveTriangles(scene.views(mesh).indices());
}
