// The engine answers in world coordinates, and a little later: by then the mesh
// that was asked about may lie elsewhere.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";

/** An answer about a mesh, and the world matrix that the mesh had for it. */
export interface AnswerInPlace<T> {
  readonly answer: T;
  readonly matrix: Float64Array;
}

/** Asks the engine about a mesh, once the scene shows what was asked of it before. */
export async function askInPlace<T>(
  store: SceneStore,
  mesh: MeshHandle,
  ask: () => T | Promise<T>,
): Promise<AnswerInPlace<T>> {
  // Again, if something else that waited for this has changed the scene.
  while (store.changePending) {
    await store.settleStep();
  }
  const matrix = store.scene.matrix4(mesh);
  return { answer: await ask(), matrix };
}
