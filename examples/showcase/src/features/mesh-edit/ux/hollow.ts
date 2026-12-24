// Hollow Mesh (#236): the request made of the panel's fields, the run, and what
// it did in words.
import type { HollowBackend, HollowOptions, HollowReport, MeshHandle, Scene } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { trianglesOf } from "../../../engine/ops/live-triangles";

export interface HollowResult {
  readonly beforeTriangles: number;
  readonly afterTriangles: number;
  readonly report: HollowReport;
}

export async function runHollowMeshOp(args: {
  store: SceneStore;
  mesh: MeshHandle;
  options: HollowOptions;
}): Promise<HollowResult> {
  const { store, mesh, options } = args;
  const scene = store.scene as Scene | WorkerScene;
  const beforeTriangles = trianglesOf(scene, mesh);
  const report = await scene.boolean.hollowMesh(mesh, options);
  await store.commitFrame();
  return { beforeTriangles, afterTriangles: trianglesOf(scene, mesh), report };
}

/** The Hollow Mesh panel's fields. */
export interface HollowFields {
  wallMm: number;
  backend: HollowBackend;
  /** The voxel size as typed; empty (or not a positive number) means automatic. */
  voxelSizeText: string;
  maxVoxels: number;
  /** Cap the inner shell (at most 12k cavity triangles). */
  capInnerShell: boolean;
}

/** The hollow request from the panel's fields: a wall of at least 0.1, the voxel size when one is given. */
export function hollowOptionsFrom(fields: HollowFields): HollowOptions {
  const voxelSize = Number(fields.voxelSizeText);
  return {
    wallThickness: Math.max(0.1, fields.wallMm),
    backend: fields.backend,
    ...(Number.isFinite(voxelSize) && voxelSize > 0 ? { voxelSize } : {}),
    maxVoxels: fields.maxVoxels,
    ...(fields.capInnerShell ? { maxCavityTriangles: 12000 } : {}),
  };
}

/** One line for a hollow run: the triangle counts and the cavity it made. */
export function describeHollowResult({ beforeTriangles, afterTriangles, report }: HollowResult): string {
  const { cavitiesCreated, cavityTriangles, cavityVolume } = report;
  return (
    `${beforeTriangles} -> ${afterTriangles} tris · ${cavitiesCreated} cavity ` +
    `(${cavityTriangles} cavity tris, ${cavityVolume.toFixed(1)} mm3)`
  );
}
