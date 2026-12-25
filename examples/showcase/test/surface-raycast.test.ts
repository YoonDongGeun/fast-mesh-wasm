// Raycasts: the ray through a pointer, the raycast that looks past hidden
// meshes, and what a hit means in its mesh's local positions.
import { type MeshHandle, type RaycastOptions, Scene } from "fast-mesh-wasm";
import { createSceneStore } from "fast-mesh-wasm/store";
import * as THREE from "three";
import { afterEach, describe, expect, it } from "vitest";
import { localHitPoint, nearestCorner, raycastVisibleSurface } from "../src/engine/ops/surface-raycast";
import { rayThroughPointer } from "../src/viewport/ux/surface-raycast";

const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const clean of cleanups.splice(0)) {
    clean();
  }
});

/** Triangles across a ray that comes down the z axis, at these distances from where it starts. */
function layers(...distances: number[]) {
  const scene = new Scene();
  const store = createSceneStore(scene);
  cleanups.push(() => {
    store.dispose();
    scene.free();
  });
  const meshes = distances.map((d) =>
    store.addMesh(new Float64Array([-1, -1, -d, 1, -1, -d, 0, 1, -d]), new Uint32Array([0, 1, 2])),
  );
  return {
    meshes,
    hide: (...hidden: MeshHandle[]) => hidden.forEach((m) => store.setDisplay(m, { visible: false })),
    meets: async (accept?: (mesh: MeshHandle) => boolean, options?: Pick<RaycastOptions, "cull">) =>
      (await raycastVisibleSurface(store, [0, 0, 0], [0, 0, -1], accept, options))?.mesh ?? null,
  };
}

/** One triangle's local views: corners 4, 5, 6 of a seven-vertex buffer. */
const triangleScene = {
  views: () => ({
    indices: () => new Uint32Array([0, 1, 2, 4, 5, 6]),
    positions: () =>
      new Float32Array([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0, 4]),
  }),
} as unknown as Scene;

describe("raycastVisibleSurface", () => {
  it("meets_the_nearest_mesh_that_is_shown", async () => {
    const { meshes, meets, hide } = layers(3, 1, 2);
    expect(await meets()).toBe(meshes[1]);
    hide(meshes[1]);
    expect(await meets()).toBe(meshes[2]);
    hide(meshes[0], meshes[2]);
    expect(await meets()).toBeNull();
  });

  it("looks_past_as_many_hidden_meshes_as_there_are", async () => {
    const { meshes, meets, hide } = layers(...Array.from({ length: 20 }, (_, k) => k + 1));
    hide(...meshes.slice(0, -1));
    expect(await meets()).toBe(meshes[19]);
  });

  it("reaches_a_copy_that_lies_on_its_hidden_original", async () => {
    const { meshes, meets, hide } = layers(2, 2);
    expect(await meets()).toBe(meshes[0]);
    hide(meshes[0]);
    expect(await meets()).toBe(meshes[1]);
  });

  it("looks_past_meshes_that_are_not_accepted_and_faces_that_are_culled", async () => {
    const { meshes, meets, hide } = layers(1, 1, 2);
    expect(await meets((m) => m !== meshes[0])).toBe(meshes[1]);
    expect(await meets((m) => m === meshes[2])).toBe(meshes[2]);
    expect(await meets((m) => m === meshes[2], { cull: "back" })).toBe(meshes[2]);
    expect(await meets((m) => m === meshes[2], { cull: "front" })).toBeNull();
    hide(meshes[2]);
    expect(await meets((m) => m === meshes[2])).toBeNull();
  });
});

describe("rayThroughPointer", () => {
  const canvas = {
    getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 100 }),
  } as unknown as HTMLCanvasElement;
  const camera = new THREE.PerspectiveCamera(45, 2, 0.1, 100);
  camera.position.set(0, 0, 5);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  it("aims_the_canvas_center_along_the_view", () => {
    const ray = rayThroughPointer(new THREE.Raycaster(), canvas, camera, 110, 70);
    expect(ray.origin.toArray()).toEqual([0, 0, 5]);
    expect(ray.direction.x).toBeCloseTo(0, 9);
    expect(ray.direction.y).toBeCloseTo(0, 9);
    expect(ray.direction.z).toBeCloseTo(-1, 9);
  });

  it("aims_the_top_left_corner_up_and_left", () => {
    const ray = rayThroughPointer(new THREE.Raycaster(), canvas, camera, 10, 20);
    expect(ray.direction.x).toBeLessThan(0);
    expect(ray.direction.y).toBeGreaterThan(0);
    expect(ray.direction.z).toBeLessThan(0);
  });
});

describe("hit_in_local_positions", () => {
  const hit = { mesh: 1 as unknown as MeshHandle, triangle: 1, barycentric: [0.2, 0.5, 0.3] as [number, number, number] };

  it("snaps_to_the_nearest_corner", () => {
    expect(nearestCorner(triangleScene, hit)).toBe(5);
    expect(nearestCorner(triangleScene, { ...hit, barycentric: [0.6, 0.2, 0.2] })).toBe(4);
    expect(nearestCorner(triangleScene, { ...hit, barycentric: [0.1, 0.3, 0.6] })).toBe(6);
    // Nearer to that of a lesser weight, which is on the short side.
    expect(nearestCorner(triangleScene, { ...hit, barycentric: [0.3, 0.3, 0.4] })).toBe(4);
  });

  it("interpolates_the_corners_by_their_weights", () => {
    const [x, y, z] = localHitPoint(triangleScene, hit);
    expect(x).toBeCloseTo(0.2, 9);
    expect(y).toBeCloseTo(1, 9);
    expect(z).toBeCloseTo(1.2, 9);
  });
});
