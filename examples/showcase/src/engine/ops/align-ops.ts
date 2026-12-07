// Rigid ICP, landmark, multistage registration, and reflection symmetry plane detection.
import type {
  CoarseAlignMethod,
  IcpObjective,
  LandmarkAlignment,
  LandmarkPair,
  MeshHandle,
  RegisterResult,
  RegistrationReport,
  SceneLike,
  SymmetryPlaneReport,
} from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import { applyPlacementToStore, inOneStep } from "./mesh-snapshot";

/** The scene's alignment domain, or a throw when the engine has none. */
function alignDomain(store: SceneStore): NonNullable<SceneLike["align"]> {
  if (!store.scene.align) {
    throw new Error("Alignment is unavailable");
  }
  return store.scene.align;
}

/**
 * Rigid ICP registration (`scene.align.register`) applied through `store.setPlacement`
 * so alignment commits as a single undoable placement step.
 */
export async function runIcpAlign(params: {
  store: SceneStore;
  moving: MeshHandle;
  fixed: MeshHandle;
  maxIterations: number;
  overlap: number;
  maxDistance?: number;
}): Promise<RegisterResult> {
  const { store, moving, fixed, maxIterations, overlap, maxDistance } = params;
  if (!store.scene.align) {
    throw new Error("Rigid registration is unavailable");
  }
  const result = await store.scene.align.register(moving, fixed, {
    maxIterations,
    overlap,
    ...(maxDistance !== undefined && maxDistance > 0 ? { maxDistance } : {}),
    apply: false,
  });
  // Its scale is not solved for, and stays.
  applyPlacementToStore(store, moving, result.placement);
  return { ...result, applied: true, notApplied: null };
}

/**
 * Landmark alignment (`scene.align.alignByLandmarks`, #253): moves `moving` so
 * its world `pairs[i].source` points best meet the `target` ones (rigid, or with
 * a uniform scale), as one undo step.
 */
export async function runLandmarkAlign(params: {
  store: SceneStore;
  moving: MeshHandle;
  fixed: MeshHandle;
  pairs: readonly LandmarkPair[];
  allowScaling: boolean;
}): Promise<LandmarkAlignment> {
  const { store, moving, fixed, pairs, allowScaling } = params;
  const align = alignDomain(store);
  return inOneStep(store, null, async () => await align.alignByLandmarks(moving, fixed, pairs, allowScaling));
}

/** Both stages of a coarse + ICP run (#253). */
export interface MultistageAlignResult {
  coarse: RegistrationReport;
  fine: RegistrationReport;
}

/**
 * Coarse pre-alignment, then ICP (`scene.align.registerMultistage` twice, #253):
 * the coarse stage alone (no ICP iterations) and then ICP from its pose with
 * no coarse stage, so each stage reports its own RMSE. Both placements land in
 * one history step, so one undo puts the mesh back.
 */
export async function runMultistageAlign(params: {
  store: SceneStore;
  moving: MeshHandle;
  fixed: MeshHandle;
  coarseMethod: CoarseAlignMethod;
  objective: IcpObjective;
  maxIterations: number;
  overlap: number;
  maxDistance?: number;
}): Promise<MultistageAlignResult> {
  const { store, moving, fixed, coarseMethod, objective, maxIterations, overlap, maxDistance } = params;
  const align = alignDomain(store);
  const shared = { objective, overlap, ...(maxDistance !== undefined && maxDistance > 0 ? { maxDistance } : {}) };
  return inOneStep(store, null, async () => {
    const coarse = await align.registerMultistage(moving, fixed, { ...shared, coarseMethod, maxIterations: 0 });
    const fine = await align.registerMultistage(moving, fixed, { ...shared, coarseMethod: "none", maxIterations });
    return { coarse, fine };
  });
}

/** The mesh's dominant reflection symmetry plane in world space (`scene.align.detectSymmetryPlane`, #253). */
export async function runDetectSymmetryPlane(store: SceneStore, mesh: MeshHandle): Promise<SymmetryPlaneReport> {
  return await alignDomain(store).detectSymmetryPlane(mesh);
}
