// The drain hole (#236): what it is like, punching one at a point of a surface
// (a plug it makes becomes an item of its own), and what that did in words.
import type { DrainHoleOptions, DrainHoleReport, MeshHandle, Scene, Vec3 } from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { Matrix4, Vector3 } from "three";
import type { EditorDocument } from "../../../editor-core/document/editor-document";
import { trianglesOf } from "../../../engine/ops/live-triangles";
import { raycastVisibleSurface } from "../../../engine/ops/surface-raycast";
import { computeHitPointAndWorldNormal, type SurfacePoint } from "./surface-orientation";

/** Lengths in millimetres. */
export interface DrainParams {
  readonly diameter: number;
  /** How far it goes in, unless it goes through the wall. */
  readonly depth: number;
  readonly through: boolean;
  readonly outerChamfer: number;
  readonly taperDeg: number;
  /** Makes a plug for the hole too. */
  readonly generatePlug: boolean;
}

export const DEFAULT_DRAIN: DrainParams = {
  diameter: 4,
  depth: 12,
  through: false,
  outerChamfer: 0.5,
  taperDeg: 0,
  generatePlug: false,
};

export interface DrainResult {
  readonly beforeTriangles: number;
  readonly afterTriangles: number;
  readonly plugs: readonly MeshHandle[];
  readonly report: DrainHoleReport;
}

/** Punches one hole. Call it inside an edit. */
export async function executeDrainHoleAtHit(args: {
  store: SceneStore;
  app: Pick<EditorDocument, "adoptSceneMesh">;
  target: MeshHandle;
  targetName: string;
  hitPoint: Readonly<Vec3>;
  hitNormal: Readonly<Vec3>;
  params: DrainParams;
}): Promise<DrainResult> {
  const { store, app, target, targetName, hitPoint, hitNormal, params } = args;
  const scene = store.scene as Scene | WorkerScene;
  const beforeTriangles = trianglesOf(scene, target);
  const diameter = Math.max(0.1, params.diameter);
  const outerChamfer = Math.max(0, Math.min(params.outerChamfer, diameter * 0.45));
  const options: DrainHoleOptions = {
    surfacePoint: [hitPoint[0], hitPoint[1], hitPoint[2]],
    surfaceNormal: [hitNormal[0], hitNormal[1], hitNormal[2]],
    diameter,
    ...(params.through ? {} : { depth: Math.max(params.depth, outerChamfer + 0.05) }),
    outerChamfer,
    taperAngleDeg: params.taperDeg,
    generatePlug: params.generatePlug,
    ...(params.generatePlug ? { plugClearance: Math.min(0.15, diameter * 0.2) } : {}),
  };
  const report = await scene.boolean.punchDrainHole(target, options);
  const { plugs } = report;
  plugs.forEach((plug, k) => {
    app.adoptSceneMesh(store, plug, plugs.length > 1 ? `${targetName} plug ${k + 1}` : `${targetName} plug`);
  });
  await store.commitFrame();
  return { beforeTriangles, afterTriangles: trianglesOf(scene, target), plugs, report };
}

/** One line for a drain hole: the triangle counts, and the plugs adopted. */
export function describeDrainResult({ beforeTriangles, afterTriangles, plugs, report }: DrainResult): string {
  const plugText = plugs.length > 0 ? ` · ${plugs.length} plug adopted` : "";
  return `${beforeTriangles} -> ${afterTriangles} tris (${report.holesPunched} hole${plugText})`;
}

/** Where a ray from above meets the middle of the mesh's box, or the top of that box if it meets nothing. */
export async function findCenterSurfaceHit(scene: Scene | WorkerScene, mesh: MeshHandle): Promise<SurfacePoint | null> {
  const positions = scene.views(mesh).positions();
  if (positions.length === 0) {
    return null;
  }
  const toWorld = new Matrix4().fromArray(Array.from(scene.matrix4(mesh)));
  const [min, max] = [new Vector3().setScalar(Infinity), new Vector3().setScalar(-Infinity)];
  const v = new Vector3();
  for (let k = 0; k < positions.length; k += 3) {
    v.set(positions[k], positions[k + 1], positions[k + 2]).applyMatrix4(toWorld);
    min.min(v);
    max.max(v);
  }
  const [x, y] = [(min.x + max.x) / 2, (min.y + max.y) / 2];
  const above: Vec3 = [x, y, max.z + Math.max(1, max.z - min.z)];
  const hit = await raycastVisibleSurface(scene, above, [0, 0, -1], (candidate) => candidate === mesh);
  const met = hit === null ? null : computeHitPointAndWorldNormal(scene, hit);
  return met ?? { point: [x, y, max.z], normal: [0, 0, 1] };
}
