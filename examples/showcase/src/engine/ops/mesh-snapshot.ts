// Mesh snapshot extraction, cloning, mirroring, and shared Scene/WorkerScene bridge helpers.
import type { EditOp, MeshHandle, Placement, Scene, SceneLike } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { bounds, type Vec3 } from "../../io/mesh-data";
import type { LoadedMesh } from "../../io/protocol";
import { liveVertexIds } from "../../shared/domain/mesh-verts";
import { selectMesh } from "../../shared/domain/selection";
import type { MeshItemPort, MeshRegistrationPort } from "../ports";

export type MirrorAxis = "x" | "y" | "z";

export interface LiveMeshSnapshot {
  /** Local positions, relative to {@link origin}: see {@link originPositions} to add them as a mesh. */
  positions: Float64Array;
  indices: Uint32Array;
  colors?: Uint8Array;
  uvs?: Float32Array;
  origin: Vec3;
  placement: Placement;
  center: Vec3;
  radius: number;
  /** Total vertex slot count in the source mesh and mapping from compacted index -> original slot. */
  sourceVertexSlots: number;
  compactedToSource: Uint32Array;
}

/** True when `scene` runs inside a Worker host (`WorkerScene`), false for synchronous `Scene`. */
export function isWorkerScene(scene: SceneLike): scene is WorkerScene {
  return "status" in scene;
}

export function asSyncScene(scene: SceneLike): Scene {
  return scene as unknown as Scene;
}

/**
 * Extracts live, compacted mesh buffers (skipping dead `[0,0,0]` triangle slots)
 * alongside optional vertex colors, UVs, origin, and placement.
 */
export function extractLiveMeshData(scene: SceneLike, mesh: MeshHandle): LiveMeshSnapshot {
  const v = scene.views(mesh);
  const srcPos = v.positions();
  const srcIdx = v.indices();
  const srcCol = v.colors?.();
  const srcUv = v.uvs?.();
  const originFn = (scene as { origin?: (m: MeshHandle) => Vec3 }).origin;
  const origin: Vec3 = typeof originFn === "function" ? originFn.call(scene, mesh) : [0, 0, 0];
  const placement = scene.placement(mesh);

  const vertCount = Math.floor(srcPos.length / 3);
  const used = new Uint8Array(vertCount);
  let liveTriCount = 0;

  for (let k = 0; k + 2 < srcIdx.length; k += 3) {
    const a = srcIdx[k];
    const b = srcIdx[k + 1];
    const c = srcIdx[k + 2];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    liveTriCount++;
    used[a] = 1;
    used[b] = 1;
    used[c] = 1;
  }

  const remap = new Int32Array(vertCount).fill(-1);
  let liveVertCount = 0;
  for (let i = 0; i < vertCount; i++) {
    if (used[i] === 1) {
      remap[i] = liveVertCount++;
    }
  }

  // Fallback for vertex-only / all-dead edge case: keep slot 0..vertCount-1 intact
  if (liveTriCount === 0 && vertCount > 0) {
    const positions = new Float64Array(vertCount * 3);
    for (let i = 0; i < vertCount * 3; i++) {
      positions[i] = srcPos[i];
    }
    const { center, radius } = bounds(positions);
    const directMap = new Uint32Array(vertCount);
    for (let i = 0; i < vertCount; i++) directMap[i] = i;
    return {
      positions,
      indices: new Uint32Array(0),
      ...(srcCol ? { colors: new Uint8Array(srcCol.subarray(0, vertCount * 4)) } : {}),
      ...(srcUv ? { uvs: new Float32Array(srcUv.subarray(0, vertCount * 2)) } : {}),
      origin: [origin[0], origin[1], origin[2]],
      placement: {
        rotation: [...placement.rotation],
        translation: [placement.translation[0], placement.translation[1], placement.translation[2]],
        ...(placement.scale ? { scale: [...placement.scale] as [number, number, number] } : {}),
      },
      center,
      radius,
      sourceVertexSlots: vertCount,
      compactedToSource: directMap,
    };
  }

  const positions = new Float64Array(liveVertCount * 3);
  const compactedToSource = new Uint32Array(liveVertCount);
  const colors = srcCol ? new Uint8Array(liveVertCount * 4) : undefined;
  const uvs = srcUv ? new Float32Array(liveVertCount * 2) : undefined;
  for (let oldV = 0; oldV < vertCount; oldV++) {
    const nv = remap[oldV];
    if (nv === -1) continue;
    compactedToSource[nv] = oldV;
    positions[3 * nv] = srcPos[3 * oldV];
    positions[3 * nv + 1] = srcPos[3 * oldV + 1];
    positions[3 * nv + 2] = srcPos[3 * oldV + 2];
    if (colors && srcCol) {
      colors[4 * nv] = srcCol[4 * oldV];
      colors[4 * nv + 1] = srcCol[4 * oldV + 1];
      colors[4 * nv + 2] = srcCol[4 * oldV + 2];
      colors[4 * nv + 3] = srcCol[4 * oldV + 3];
    }
    if (uvs && srcUv) {
      uvs[2 * nv] = srcUv[2 * oldV];
      uvs[2 * nv + 1] = srcUv[2 * oldV + 1];
    }
  }

  const indices = new Uint32Array(liveTriCount * 3);
  let outT = 0;
  for (let k = 0; k + 2 < srcIdx.length; k += 3) {
    const a = srcIdx[k];
    const b = srcIdx[k + 1];
    const c = srcIdx[k + 2];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    indices[outT++] = remap[a];
    indices[outT++] = remap[b];
    indices[outT++] = remap[c];
  }

  const { center, radius } = bounds(positions);
  return {
    positions,
    indices,
    ...(colors ? { colors } : {}),
    ...(uvs ? { uvs } : {}),
    origin: [origin[0], origin[1], origin[2]],
    placement: {
      rotation: [...placement.rotation],
      translation: [placement.translation[0], placement.translation[1], placement.translation[2]],
      ...(placement.scale ? { scale: [...placement.scale] as [number, number, number] } : {}),
    },
    center,
    radius,
    sourceVertexSlots: vertCount,
    compactedToSource,
  };
}

export function applyPlacementToStore(store: SceneStore, mesh: MeshHandle, placement: Placement): void {
  store.setPlacement(mesh, {
    rotation: [...placement.rotation],
    translation: [placement.translation[0], placement.translation[1], placement.translation[2]],
    ...(placement.scale ? { scale: [placement.scale[0], placement.scale[1], placement.scale[2]] } : {}),
  });
}

/**
 * The snapshot's positions with its origin added, as `addMesh` takes them:
 * added with that same origin, the new mesh has the local positions and
 * origin of the one the snapshot is of, so one placement puts both in the
 * same place.
 */
export function originPositions(snap: LiveMeshSnapshot): Float64Array {
  const out = new Float64Array(snap.positions.length);
  for (let k = 0; k < out.length; k++) {
    out[k] = snap.positions[k] + snap.origin[k % 3];
  }
  return out;
}

/** The loaded-mesh fields of a snapshot: its geometry around its origin, and its size. */
export function loadedFromSnapshot(snap: LiveMeshSnapshot): Pick<LoadedMesh, "positions" | "indices" | "center" | "radius"> {
  return { positions: originPositions(snap), indices: snap.indices, center: snap.origin, radius: snap.radius };
}

/** Adds the mesh a snapshot is of to a scratch scene, where it is in its own (its origin, placement and scale). */
export function addSnapshot(scratch: Scene, snap: LiveMeshSnapshot): MeshHandle {
  const mesh = scratch.addMesh(originPositions(snap), snap.indices, { origin: snap.origin });
  scratch.setPlacement(mesh, snap.placement);
  return mesh;
}

/**
 * Runs `work` inside one history step: committed when it settles, reverted
 * when it throws (the meshes it added or removed leave or rejoin the list;
 * `app` is null for work that adds and removes none).
 */
export async function inOneStep<T>(
  store: SceneStore,
  app: Pick<MeshRegistrationPort, "syncMeshes"> | null,
  work: () => Promise<T>,
): Promise<T> {
  let stepOpen = false;
  let cancelled = false;
  const unsub =
    typeof store.onHistory === "function"
      ? store.onHistory((event) => {
          if (event.type === "cancel") {
            cancelled = true;
            stepOpen = false;
          }
        })
      : () => {};
  try {
    store.beginStep();
    stepOpen = true;
    const value = await work();
    if (stepOpen && !cancelled) {
      stepOpen = false;
      store.endStep();
    }
    return value;
  } catch (err) {
    if (stepOpen && !cancelled) {
      stepOpen = false;
      store.cancelStep();
      app?.syncMeshes(store);
    }
    throw err;
  } finally {
    unsub();
  }
}

/**
 * Replaces an existing mesh's geometry in `store` via one `store.edit` batch using world
 * coordinates (used when WorkerScene falls back to the synchronous `Scene` bridge).
 */
export async function replaceMeshGeometryLocal(
  store: SceneStore,
  mesh: MeshHandle,
  localPositions: Float64Array,
  indices: Uint32Array,
): Promise<void> {
  const views = store.scene.views(mesh);
  const oldPos = views.positions();
  const oldIdx = views.indices();
  const matrix = store.scene.matrix4(mesh);

  const oldTris: number[] = [];
  for (let k = 0; k + 2 < oldIdx.length; k += 3) {
    if (oldIdx[k] !== 0 || oldIdx[k + 1] !== 0 || oldIdx[k + 2] !== 0) {
      oldTris.push(k / 3);
    }
  }
  const oldVerts = liveVertexIds(Math.floor(oldPos.length / 3), oldIdx);

  const worldPositions = new Float64Array(localPositions.length);
  for (let i = 0; i < localPositions.length; i += 3) {
    const lx = localPositions[i];
    const ly = localPositions[i + 1];
    const lz = localPositions[i + 2];
    worldPositions[i] = matrix[0] * lx + matrix[4] * ly + matrix[8] * lz + matrix[12];
    worldPositions[i + 1] = matrix[1] * lx + matrix[5] * ly + matrix[9] * lz + matrix[13];
    worldPositions[i + 2] = matrix[2] * lx + matrix[6] * ly + matrix[10] * lz + matrix[14];
  }

  const ops: EditOp[] = [];
  if (oldTris.length > 0) {
    ops.push({ op: "removeTriangles", triangles: oldTris });
  }
  if (oldVerts.length > 0) {
    ops.push({ op: "removeVertices", vertices: oldVerts });
  }
  const addVertOpIdx = ops.length;
  ops.push({ op: "addVertices", positions: worldPositions });
  if (indices.length > 0) {
    const triRefs = Array.from(indices, (v) => ({ ref: [addVertOpIdx, v] as const }));
    ops.push({ op: "addTriangles", triangles: triRefs });
  }
  await store.edit(mesh, ops);
}

/**
 * Clones an existing mesh's live geometry, attributes, and placement as
 * `"<name> copy"`, in one undo step (undo removes the copy).
 */
export function duplicateMesh(store: SceneStore, app: MeshRegistrationPort, item: MeshItemPort): MeshItemPort {
  const snap = extractLiveMeshData(store.scene, item.mesh);
  const loaded: LoadedMesh = {
    name: `${item.name} copy`,
    ...loadedFromSnapshot(snap),
    ...(snap.colors ? { colors: snap.colors } : {}),
    ...(snap.uvs ? { uvs: snap.uvs } : {}),
    volumeId: item.volumeId,
    preset: item.preset,
  };
  store.beginStep();
  let copy: MeshItemPort;
  try {
    copy = app.addMesh(store, loaded, { undoable: true });
    applyPlacementToStore(store, copy.mesh, snap.placement);
  } catch (err) {
    store.cancelStep();
    app.syncMeshes(store);
    throw err;
  }
  store.endStep();
  const srcColoring = store.getSnapshot().meshes.get(item.mesh)?.display.coloring ?? null;
  if (srcColoring !== null) {
    store.setDisplay(copy.mesh, { coloring: { ...srcColoring } });
  }
  selectMesh(app, (m) => store.select(m), store.getSnapshot().selection, copy.mesh, false);
  return copy;
}

/** A world plane to mirror across: a point on it and its unit normal (#253). */
export interface MirrorPlane {
  point: Vec3;
  normal: Vec3;
}

/**
 * Mirrors a mesh across the chosen local X/Y/Z axis, or across a world plane, and
 * reverses every live triangle winding `(a, b, c) -> (a, c, b)` so outward normals
 * are preserved, in a single undo step.
 */
export async function mirrorMesh(store: SceneStore, mesh: MeshHandle, across: MirrorAxis | MirrorPlane): Promise<void> {
  const plane = typeof across === "string" ? null : across;
  const axisIdx = plane !== null ? -1 : across === "x" ? 0 : across === "y" ? 1 : 2;
  const views = store.scene.views(mesh);
  const srcPos = views.positions();
  const srcIdx = views.indices();
  const matrix = store.scene.matrix4(mesh);

  const vertCount = Math.floor(srcPos.length / 3);
  const vertices = liveVertexIds(vertCount, srcIdx);
  if (vertices.length === 0) {
    return;
  }

  // Transform mirrored local coordinates into world space because Scene.edit takes world positions.
  const e0 = matrix[0];
  const e1 = matrix[1];
  const e2 = matrix[2];
  const e4 = matrix[4];
  const e5 = matrix[5];
  const e6 = matrix[6];
  const e8 = matrix[8];
  const e9 = matrix[9];
  const e10 = matrix[10];
  const e12 = matrix[12];
  const e13 = matrix[13];
  const e14 = matrix[14];

  const [nx, ny, nz] = plane?.normal ?? [0, 0, 0];
  const [px, py, pz] = plane?.point ?? [0, 0, 0];

  const worldPos = new Float64Array(vertices.length * 3);
  for (let i = 0; i < vertices.length; i++) {
    const slot = vertices[i];
    let lx = srcPos[3 * slot];
    let ly = srcPos[3 * slot + 1];
    let lz = srcPos[3 * slot + 2];
    if (axisIdx === 0) lx = lx === 0 ? 0 : -lx;
    else if (axisIdx === 1) ly = ly === 0 ? 0 : -ly;
    else if (axisIdx === 2) lz = lz === 0 ? 0 : -lz;

    let wx = e0 * lx + e4 * ly + e8 * lz + e12;
    let wy = e1 * lx + e5 * ly + e9 * lz + e13;
    let wz = e2 * lx + e6 * ly + e10 * lz + e14;
    if (plane !== null) {
      const twice = 2 * ((wx - px) * nx + (wy - py) * ny + (wz - pz) * nz);
      wx -= twice * nx;
      wy -= twice * ny;
      wz -= twice * nz;
    }
    worldPos[3 * i] = wx;
    worldPos[3 * i + 1] = wy;
    worldPos[3 * i + 2] = wz;
  }

  const liveTris: number[] = [];
  const flippedTris: number[] = [];
  for (let k = 0; k + 2 < srcIdx.length; k += 3) {
    const a = srcIdx[k];
    const b = srcIdx[k + 1];
    const c = srcIdx[k + 2];
    if (a === 0 && b === 0 && c === 0) {
      continue;
    }
    liveTris.push(k / 3);
    flippedTris.push(a, c, b);
  }

  const ops: EditOp[] = [{ op: "setPositions", vertices, positions: worldPos }];
  if (liveTris.length > 0) {
    ops.push({ op: "removeTriangles", triangles: liveTris });
    ops.push({ op: "addTriangles", triangles: flippedTris });
  }
  await store.edit(mesh, ops);
}
