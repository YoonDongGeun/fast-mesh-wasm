// How many triangles a mesh has, and which vertices. A triangle that was removed
// keeps its slot in the index buffer, as (0, 0, 0), and a vertex its place in the
// positions: the buffers' lengths say less than they seem to.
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

/** Whether the mesh has any at all, which usually the first one tells. `false` too once it has been removed. */
export function hasTriangles(scene: Pick<SceneLike, "views">, mesh: MeshHandle): boolean {
  try {
    return Array.prototype.some.call(scene.views(mesh).indices(), (vertex: number) => vertex !== 0);
  } catch {
    return false;
  }
}

/** The vertices that the triangles use, in ascending order. */
export function liveVertices(indices: ArrayLike<number>): Uint32Array {
  let slots = 0;
  for (let k = 0; k < indices.length; k++) {
    slots = Math.max(slots, indices[k] + 1);
  }
  const used = new Uint8Array(slots);
  let count = 0;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    if (indices[k] !== 0 || indices[k + 1] !== 0 || indices[k + 2] !== 0) {
      for (let corner = k; corner < k + 3; corner++) {
        count += 1 - used[indices[corner]];
        used[indices[corner]] = 1;
      }
    }
  }
  const live = new Uint32Array(count);
  for (let vertex = 0, at = 0; vertex < slots; vertex++) {
    if (used[vertex] === 1) {
      live[at++] = vertex;
    }
  }
  return live;
}
