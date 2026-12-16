// Pure mesh-local scaling & local extent math (zero Three.js) shared between TransformPanel and Scale gizmo.
import type { EditResult, MeshHandle } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { liveVertexIds } from "./mesh-verts";
import type { Vec3 } from "./vec3";

export { liveVertexIds };

/** The factor a scale gizmo took an object from `start` to `end` by, per axis. */
export function scaleFactor(
  start: { x: number; y: number; z: number },
  end: { x: number; y: number; z: number },
): [number, number, number] {
  return [end.x / start.x, end.y / start.y, end.z / start.z];
}

/** Computes axis-aligned bounds across live triangles (falling back to all vertex slots if none live). */
export function computeLocalExtents(
  positions: ArrayLike<number>,
  indices: ArrayLike<number>,
): { min: Vec3; max: Vec3; extents: Vec3 } {
  let x0 = Infinity;
  let y0 = Infinity;
  let z0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let z1 = -Infinity;
  const expand = (v: number) => {
    const x = positions[3 * v];
    const y = positions[3 * v + 1];
    const z = positions[3 * v + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) {
      return;
    }
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    if (z < z0) z0 = z;
    if (z > z1) z1 = z;
  };
  let anyLive = false;
  for (let k = 0; k + 2 < indices.length; k += 3) {
    const a = indices[k];
    const b = indices[k + 1];
    const c = indices[k + 2];
    if (a !== 0 || b !== 0 || c !== 0) {
      anyLive = true;
      expand(a);
      expand(b);
      expand(c);
    }
  }
  if (!anyLive) {
    const n = Math.floor(positions.length / 3);
    for (let v = 0; v < n; v++) {
      expand(v);
    }
  }
  if (!(x0 <= x1)) {
    return { min: [0, 0, 0], max: [0, 0, 0], extents: [0, 0, 0] };
  }
  return {
    min: [x0, y0, z0],
    max: [x1, y1, z1],
    extents: [x1 - x0, y1 - y0, z1 - z0],
  };
}

/**
 * Computes world-space `setPositions` payloads scaling local vertex positions by `factor`
 * around `(0, 0, 0)` in mesh-local space, then transforming back through column-major 4x4 `matrix4`.
 */
export function buildScaledWorldPositions(
  localPositions: ArrayLike<number>,
  indices: ArrayLike<number>,
  matrix4: ArrayLike<number>,
  factor: readonly [number, number, number],
): { vertices: Uint32Array; positions: Float64Array } {
  const vertexCount = Math.floor(localPositions.length / 3);
  const vertices = liveVertexIds(vertexCount, indices);
  const out = new Float64Array(vertices.length * 3);
  const [sx, sy, sz] = factor;
  for (let i = 0; i < vertices.length; i++) {
    const slot = vertices[i];
    const lx = localPositions[3 * slot] * sx;
    const ly = localPositions[3 * slot + 1] * sy;
    const lz = localPositions[3 * slot + 2] * sz;
    const w = 1 / (matrix4[3] * lx + matrix4[7] * ly + matrix4[11] * lz + matrix4[15]);
    out[3 * i] = (matrix4[0] * lx + matrix4[4] * ly + matrix4[8] * lz + matrix4[12]) * w;
    out[3 * i + 1] = (matrix4[1] * lx + matrix4[5] * ly + matrix4[9] * lz + matrix4[13]) * w;
    out[3 * i + 2] = (matrix4[2] * lx + matrix4[6] * ly + matrix4[10] * lz + matrix4[14]) * w;
  }
  return { vertices, positions: out };
}

/**
 * Scales a mesh cleanly in mesh-local space as a single undoable edit step.
 */
export async function applyMeshScale(
  store: SceneStore,
  mesh: MeshHandle,
  factor: readonly [number, number, number],
): Promise<EditResult | null> {
  const [sx, sy, sz] = factor;
  if (
    !Number.isFinite(sx) ||
    !Number.isFinite(sy) ||
    !Number.isFinite(sz) ||
    sx <= 0 ||
    sy <= 0 ||
    sz <= 0
  ) {
    throw new Error("Scale factors must be positive finite numbers");
  }
  if (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9 && Math.abs(sz - 1) < 1e-9) {
    return null;
  }
  const views = store.scene.views(mesh);
  const positions = views.positions();
  const indices = views.indices();
  const matrix = store.scene.matrix4(mesh);
  const { vertices, positions: nextWorld } = buildScaledWorldPositions(positions, indices, matrix, [sx, sy, sz]);
  if (vertices.length === 0) {
    return null;
  }
  return store.edit(mesh, [{ op: "setPositions", vertices, positions: nextWorld }]);
}
