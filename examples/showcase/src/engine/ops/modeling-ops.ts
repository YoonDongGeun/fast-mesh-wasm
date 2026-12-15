// Destructive plane cut, offset/shell, resampling, extrusion, denoise, convex hull,
// wrap, lattice, and relief modeling operations.
import type {
  ConvexHullPoints,
  ConvexHullResult,
  CutReport,
  DelaunayFlipOptions,
  DelaunayFlipReport,
  DenoiseOptions,
  DenoiseReport,
  ExtrudeBaseOptions,
  ExtrudeBaseResult,
  ExtrudeFacesOptions,
  ExtrudeFacesResult,
  Heightfield,
  IsotropicRemeshOptions,
  LatticeOptions,
  LatticePlan,
  LatticePreview,
  LatticeReport,
  MeshHandle,
  OffsetAlgorithm,
  OffsetReport,
  PlacementInput,
  PrimitiveMesh,
  Scene,
  SceneLike,
  SectionPlane,
  ShellReport,
  SimplifyReport,
  SubdivideReport,
  SurfaceRemeshReport,
  WrapOptions,
  WrapPlan,
  WrapResult,
} from "fast-mesh-wasm";
import type { SceneStore } from "fast-mesh-wasm/store";
import type { WorkerScene } from "fast-mesh-wasm/worker";
import { selectMesh } from "../../shared/domain/selection";
import type { MeshItemPort, MeshRegistrationPort } from "../ports";
import { ensureWave6Wasm } from "../wave6-wasm-lazy";
import {
  addSnapshot,
  asSyncScene,
  extractLiveMeshData,
  isWorkerScene,
  replaceMeshGeometryLocal,
} from "./mesh-snapshot";

export type CutAxis = "x" | "y" | "z" | "custom";
export type CutKeepSide = "+" | "-";
export type OffsetModeAlgorithm = "auto" | OffsetAlgorithm;

/** Builds a world-space SectionPlane from axis, custom normal, signed offset, and keep-side (`+` | `-`). */
export function buildCutPlane(
  axis: CutAxis,
  offset: number,
  keepSide: CutKeepSide,
  customNormal?: readonly [number, number, number],
): SectionPlane {
  let nx = 1;
  let ny = 0;
  let nz = 0;
  if (axis === "x") {
    nx = 1;
    ny = 0;
    nz = 0;
  } else if (axis === "y") {
    nx = 0;
    ny = 1;
    nz = 0;
  } else if (axis === "z") {
    nx = 0;
    ny = 0;
    nz = 1;
  } else if (customNormal) {
    const len = Math.hypot(customNormal[0], customNormal[1], customNormal[2]);
    if (len > 1e-12) {
      nx = customNormal[0] / len;
      ny = customNormal[1] / len;
      nz = customNormal[2] / len;
    }
  }
  const cleanZero = (n: number): number => (n === 0 ? 0 : n);
  const origin: [number, number, number] = [
    cleanZero(nx * offset),
    cleanZero(ny * offset),
    cleanZero(nz * offset),
  ];
  const sign = keepSide === "-" ? -1 : 1;
  return {
    origin,
    normal: [cleanZero(nx * sign), cleanZero(ny * sign), cleanZero(nz * sign)],
  };
}

/** Runs destructive plane cut (`boolean.cut` / `cutByPlane`), discarding the non-kept half cleanly. */
export async function runPlaneCut(params: {
  store: SceneStore;
  mesh: MeshHandle;
  axis: CutAxis;
  customNormal?: readonly [number, number, number];
  offset: number;
  cap: boolean;
  keepSide: CutKeepSide;
}): Promise<CutReport> {
  const { store, mesh, axis, customNormal, offset, cap, keepSide } = params;
  const plane = buildCutPlane(axis, offset, keepSide, customNormal);

  if (!isWorkerScene(store.scene)) {
    const syncScene = asSyncScene(store.scene);
    const report = syncScene.boolean.cut(mesh, plane, { cap });
    syncScene.removeMesh(report.removed);
    return report;
  }

  // WorkerScene does not yet expose cutByPlane RPC: run in temporary sync Scene and write back.
  const snap = extractLiveMeshData(store.scene, mesh);
  const { Scene } = await import("fast-mesh-wasm");
  const tmp = new Scene();
  try {
    const tmpMesh = addSnapshot(tmp, snap);
    const report = tmp.boolean.cut(tmpMesh, plane, { cap });
    const outSnap = extractLiveMeshData(tmp, report.kept);
    await replaceMeshGeometryLocal(store, mesh, outSnap.positions, outSnap.indices);
    return { ...report, kept: mesh };
  } finally {
    tmp.free();
  }
}

/** Offsets a mesh using `"auto"` (resolves to `"normal"`), `"normal"`, `"bvhSdf"`, or `"fhEdt"`. */
export async function runOffset(params: {
  store: SceneStore;
  mesh: MeshHandle;
  distance: number;
  algorithm: OffsetModeAlgorithm;
  voxelSize?: number;
}): Promise<OffsetReport> {
  const { store, mesh, distance, algorithm, voxelSize } = params;
  const resolved: OffsetAlgorithm = algorithm === "auto" ? "normal" : algorithm;
  return store.repair(mesh, {
    op: "offset",
    distance,
    algorithm: resolved,
    ...(resolved !== "normal" && voxelSize !== undefined && voxelSize > 0 ? { voxelSize } : {}),
  });
}

/** Creates a solid walled shell with positive wall `thickness`. */
export async function runShell(params: {
  store: SceneStore;
  mesh: MeshHandle;
  thickness: number;
}): Promise<ShellReport> {
  return params.store.repair(params.mesh, {
    op: "shell",
    thickness: params.thickness,
  });
}

/** Quadric mesh decimation (`simplify`). */
export async function runSimplify(params: {
  store: SceneStore;
  mesh: MeshHandle;
  targetTriangles: number;
  preserveBoundary: boolean;
}): Promise<SimplifyReport> {
  return params.store.repair(params.mesh, {
    op: "simplify",
    targetTriangles: Math.max(1, Math.round(params.targetTriangles)),
    preserveBoundary: params.preserveBoundary,
  });
}

/** Loop subdivision (`levels` clamped to `1..3`). */
export async function runSubdivide(params: {
  store: SceneStore;
  mesh: MeshHandle;
  levels: number;
}): Promise<SubdivideReport> {
  const levels = Math.min(3, Math.max(1, Math.round(params.levels)));
  return params.store.repair(params.mesh, {
    op: "subdivide",
    method: "loop",
    levels,
  });
}

/**
 * Isotropic surface remesh (#254): the `remesh.isotropic` request, sent as
 * a `remeshSurface` repair so it is one undo step on either scene (the
 * Worker runs it off the main thread).
 */
export async function runIsotropicRemesh(params: {
  store: SceneStore;
  mesh: MeshHandle;
  options: IsotropicRemeshOptions;
}): Promise<SurfaceRemeshReport> {
  return params.store.repair(params.mesh, { op: "remeshSurface", ...params.options, mode: "isotropic" });
}

/** Extrudes a face selection (#262): one undo step, on the Worker when the scene runs there. */
export async function runExtrudeFaces(params: {
  store: SceneStore;
  mesh: MeshHandle;
  triangles: Uint32Array;
  options: ExtrudeFacesOptions;
}): Promise<ExtrudeFacesResult> {
  const { store, mesh, triangles, options } = params;
  const scene = store.scene;
  const r = await (isWorkerScene(scene) ? scene : asSyncScene(scene)).extrudeFaces(mesh, triangles, options);
  store.commitFrame();
  return r;
}

/** Extrudes a mesh's open boundary to a flat, capped base (#262): one undo step. */
export async function runExtrudeBase(params: {
  store: SceneStore;
  mesh: MeshHandle;
  options: ExtrudeBaseOptions;
}): Promise<ExtrudeBaseResult> {
  const { store, mesh, options } = params;
  const scene = store.scene;
  const r = await (isWorkerScene(scene) ? scene : asSyncScene(scene)).extrudeBase(mesh, options);
  store.commitFrame();
  return r;
}

/**
 * Feature-preserving denoise (#264) of the mesh, or of `options.region`: one
 * undo step, run by the Worker when the scene is there.
 */
export async function runDenoise(params: {
  store: SceneStore;
  mesh: MeshHandle;
  options: DenoiseOptions;
}): Promise<DenoiseReport> {
  const scene = params.store.scene;
  const run = (s: Scene | WorkerScene): DenoiseReport | Promise<DenoiseReport> =>
    s.denoise(params.mesh, params.options);
  const r = await run(isWorkerScene(scene) ? scene : asSyncScene(scene));
  params.store.commitFrame();
  return r;
}

/** Delaunay edge flips (#264) on the mesh, or on `options.region`, as {@link runDenoise}. */
export async function runDelaunayFlips(params: {
  store: SceneStore;
  mesh: MeshHandle;
  options: DelaunayFlipOptions;
}): Promise<DelaunayFlipReport> {
  const scene = params.store.scene;
  const run = (s: Scene | WorkerScene): DelaunayFlipReport | Promise<DelaunayFlipReport> =>
    s.delaunayFlips(params.mesh, params.options);
  const r = await run(isWorkerScene(scene) ? scene : asSyncScene(scene));
  params.store.commitFrame();
  return r;
}

/** What a convex hull action added: its list item and the hull's counts. */
export interface ConvexHullRunResult {
  item: MeshItemPort;
  inputPoints: number;
  vertices: number;
  triangles: number;
}

/**
 * Adds the convex hull of `sources` (their world shapes) or of world `points`
 * as a new mesh named `name`, lists it and selects it. The sources stay as
 * they are. The engine adds the mesh as one undo step (undo removes it), on
 * the Worker when the scene runs there.
 */
export async function runConvexHull(params: {
  store: SceneStore;
  app: MeshRegistrationPort;
  name: string;
  sources?: readonly Pick<MeshItemPort, "mesh">[];
  points?: ConvexHullPoints;
}): Promise<ConvexHullRunResult> {
  const { store, app, name, sources, points } = params;
  const scene = store.scene;
  const hull = (s: Scene | WorkerScene): ConvexHullResult | Promise<ConvexHullResult> =>
    points !== undefined ? s.convexHullOfPoints(points) : s.convexHull((sources ?? []).map((i) => i.mesh));
  const r = await hull(isWorkerScene(scene) ? scene : asSyncScene(scene));
  const item = app.adoptSceneMesh(store, r.mesh, name);
  selectMesh(app, (m) => store.select(m), store.getSnapshot().selection, item.mesh, false);
  store.commitFrame();
  return { item, inputPoints: r.inputPoints, vertices: r.vertices, triangles: r.triangles };
}

/** The voxel grid a wrap of `sources` with `options` takes, without running it. */
export async function planWrap(params: {
  store: SceneStore;
  sources: readonly Pick<MeshItemPort, "mesh">[];
  options: WrapOptions;
}): Promise<WrapPlan> {
  const { scene } = params.store;
  const meshes = params.sources.map((i) => i.mesh);
  return isWorkerScene(scene) ? scene.wrapPlan(meshes, params.options) : asSyncScene(scene).wrapPlan(meshes, params.options);
}

/** The voxel grid a lattice fill of `mesh` with `options` takes (#265), without running it. */
export async function planLattice(params: {
  store: SceneStore;
  mesh: MeshHandle;
  options: LatticeOptions;
}): Promise<LatticePlan> {
  const { scene } = params.store;
  return (isWorkerScene(scene) ? scene : asSyncScene(scene)).latticePlan(params.mesh, params.options);
}

/** The walls of that lattice on a coarse grid, in the mesh's local frame; the mesh stays as it is. */
export async function previewLattice(params: {
  store: SceneStore;
  mesh: MeshHandle;
  options: LatticeOptions;
}): Promise<LatticePreview> {
  const { scene } = params.store;
  return (isWorkerScene(scene) ? scene : asSyncScene(scene)).latticePreview(params.mesh, params.options);
}

/** Fills `mesh` with a lattice (#265): one undo step, on the Worker when the scene runs there. */
export async function fillLattice(params: {
  store: SceneStore;
  mesh: MeshHandle;
  options: LatticeOptions;
}): Promise<LatticeReport> {
  const { store, mesh, options } = params;
  const { scene } = store;
  const r = await (isWorkerScene(scene) ? scene : asSyncScene(scene)).latticeFill(mesh, options);
  store.commitFrame();
  return r;
}

/** What a wrap action added: its list item, and the wrap's counts and grid. */
export type WrapRunResult = { item: MeshItemPort } & Omit<WrapResult, "mesh">;

/**
 * Adds the closed envelope of `sources` (their world shapes) as a new mesh
 * named `name`, lists it and selects it. The sources stay as they are. The
 * engine adds the mesh as one undo step (undo removes it), on the Worker when
 * the scene runs there, so the page stays live meanwhile.
 */
export async function runWrap(params: {
  store: SceneStore;
  app: MeshRegistrationPort;
  name: string;
  sources: readonly Pick<MeshItemPort, "mesh">[];
  options: WrapOptions;
}): Promise<WrapRunResult> {
  const { store, app, name, options } = params;
  const scene = store.scene;
  const meshes = params.sources.map((i) => i.mesh);
  const { mesh, ...counts } = isWorkerScene(scene)
    ? await scene.wrap(meshes, options)
    : asSyncScene(scene).wrap(meshes, options);
  const item = app.adoptSceneMesh(store, mesh, name);
  selectMesh(app, (m) => store.select(m), store.getSnapshot().selection, item.mesh, false);
  store.commitFrame();
  return { item, ...counts };
}

/**
 * The buffers of a relief of `field` (#267), generated where the engine runs:
 * in the Worker scene's Worker, or on the main thread for the synchronous
 * `Scene` (`?local`). The scene is not touched.
 */
export function generateRelief(scene: SceneLike, field: Heightfield): Promise<PrimitiveMesh> {
  if (isWorkerScene(scene)) {
    return scene.generateHeightfield(field);
  }
  return ensureWave6Wasm().then((m) => m.generateHeightfield(field));
}

/**
 * Adds the relief of `field` (#267) as a new mesh named `name` at `placement`,
 * lists it and selects it. The engine builds it, on the Worker when the scene
 * runs there (only the heights cross), and adds it as one undo step: undo
 * removes it.
 */
export async function runAddRelief(params: {
  store: SceneStore;
  app: MeshRegistrationPort;
  name: string;
  field: Heightfield;
  placement: PlacementInput;
}): Promise<{ item: MeshItemPort; vertices: number; triangles: number }> {
  const { store, app, name, field, placement } = params;
  const scene = store.scene;
  const { mesh, ...counts } = isWorkerScene(scene)
    ? await scene.addHeightfield(field, { placement })
    : asSyncScene(scene).addHeightfield(field, { placement });
  const item = app.adoptSceneMesh(store, mesh, name);
  selectMesh(app, (m) => store.select(m), store.getSnapshot().selection, item.mesh, false);
  store.commitFrame();
  return { item, ...counts };
}
