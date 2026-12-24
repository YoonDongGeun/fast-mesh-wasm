// Where a mesh is drawn, for what a layer draws on it.
import type { MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type * as THREE from "three";
import type { ViewportRuntime } from "./viewport-runtime";

/**
 * Copies the mesh's world matrix into `out`: the drawn one while it is bound,
 * so that a layer keeps up with the gizmo. `false` when it is hidden or gone.
 */
export function meshMatrix(store: SceneStore, runtime: ViewportRuntime, mesh: MeshHandle, out: THREE.Matrix4): boolean {
  if (store.getSnapshot().meshes.get(mesh)?.desired.visible === false) {
    return false;
  }
  const bound = runtime.bindings.get(mesh)?.object;
  if (bound !== undefined) {
    out.copy(bound.matrixWorld);
    return true;
  }
  try {
    out.fromArray(store.scene.matrix4(mesh));
    return true;
  } catch {
    return false;
  }
}
