// The public `Scene` class: editable meshes with placements, zero-copy render
// views, per-frame change records and undo history. Wraps the raw `WasmScene`
// binding; every call into WebAssembly goes through `call` (error codes and
// panic poisoning).
import {
  checkDelaunayFlipOptions,
  checkDenoiseOptions,
  decodeDelaunayFlipReport,
  decodeDenoiseReport,
  type DelaunayFlipOptions,
  type DelaunayFlipReport,
  type DenoiseOptions,
  type DenoiseReport,
} from "./denoise.js";
import {
  decodeExtrudeBase,
  decodeExtrudeFaces,
  type ExtrudeBaseOptions,
  type ExtrudeBaseResult,
  type ExtrudeFacesOptions,
  type ExtrudeFacesResult,
  extrudeBaseArgs,
  extrudeFacesArgs,
} from "./extrude.js";
import {
  type AddHeightfieldOptions,
  checkHeightfield,
  checkHeightfieldPlacement,
  checkHeightMapRows,
  decodeHeightMapFrame,
  encodeHeightfield,
  encodeHeightMapFrame,
  encodeHeightMapOptions,
  type Heightfield,
  type HeightfieldResult,
  type HeightMap,
  type HeightMapFrame,
  type HeightMapOptions,
  heightMapMeshList,
  isHeightMapFrame,
} from "./height-map.js";
import {
  type ConvexHullOptions,
  type ConvexHullPoints,
  type ConvexHullResult,
  decodeHullCounts,
  hullMeshList,
  hullNormals,
  hullPointsBuffer,
} from "./hull.js";
import {
  checkLatticeOptions,
  decodeLatticePlan,
  decodeLatticePreview,
  decodeLatticeReport,
  DEFAULT_LATTICE_MAX_VOXELS,
  DEFAULT_LATTICE_PREVIEW_VOXELS,
  encodeLatticeOptions,
  type LatticeOptions,
  type LatticePlan,
  type LatticePreview,
  type LatticeReport,
} from "./lattice.js";
import { checkRegisterOptions } from "./register.js";
import {
  checkWrapOptions,
  decodeWrapCounts,
  decodeWrapPlan,
  encodeWrapOptions,
  type WrapGridOptions,
  wrapMeshList,
  type WrapOptions,
  type WrapPlan,
  type WrapResult,
} from "./wrap.js";
import {
  BOOLEAN_METHOD_CODES,
  BOOLEAN_OP_CODES,
  checkSurfacePathOptions,
  checkU32Int,
  COARSE_ALIGN_CODES,
  DYNTOPO_MODE_CODES,
  encodeCsgTree,
  FILL_CONTINUITY_CODES,
  FILL_CONTINUITY_FROM_CODE,
  GEODESIC_METHOD_CODES,
  ICP_OBJECTIVE_CODES,
  isBrushSculptOp,
  normalizeBooleanArgs,
  normalizeCsgBatchArgs,
  normalizeDeviationOptions,
  normalizeDyntopoCenterRadius,
  normalizeDyntopoOptions,
  normalizeFillHolesContinuityOptions,
  normalizeGeodesicOptions,
  normalizeLandmarkPairs,
  normalizeOverhangOptions,
  normalizePartialBridgeOptions,
  normalizeQualityArgs,
  QUALITY_METRIC_CODES,
  normalizeRegistrationOptions,
  normalizeSourceVertices,
  normalizeSurfacePathTarget,
  normalizeTrimCurveArgs,
  normalizeU32List,
  throwIfAborted,
} from "./options.js";
import type { Bounds, Indices, Mat3, Placement, PlacementInput, Positions64, Quat, UpdateMode, Vec3 } from "./api.js";
import { decodeChanges, type Range } from "./changes.js";
import { call, ensureInitialized, FastMeshError, finalizer, release, wasmMemory } from "./core.js";
import {
  createAlignDomain,
  createBooleanDomain,
  createDeformDomain,
  createInspectDomain,
  createRemeshDomain,
  createRepairDomain,
  createSculptDomain,
  type DeformBackend,
  type RemeshBackend,
  type RepairBackend,
  type SculptBackend,
  type SyncAlignDomain,
  type SyncBooleanDomain,
  type SyncDeformDomain,
  type SyncInspectDomain,
  type SyncRemeshDomain,
  type SyncRepairDomain,
  type SyncSculptDomain,
} from "./domains/index.js";
import { FieldHandle, MeshHandle, rotationMatrix, SectionHandle, targetsOf } from "./handles.js";
import {
  checkHistoryBudget,
  checkHistoryEntry,
  decodePermanent,
  ENTRY_EVENTS,
  EntryBook,
  type HistoryEntry,
  type PermanentListener,
  type PermanentStep,
  tellPermanent,
} from "./history.js";
import { checkInteractionPoints, copyRule, encodeRule } from "./rule.js";
import type { SceneLike } from "./scene-like.js";
import {
  brushPick,
  buildTopology,
  checkSelection,
  checkSpec,
  componentOf,
  growIds,
  invertMatrix4,
  lassoPick,
  shrinkIds,
  transformPoint,
  type IsolateReport,
  type SelectSpec,
  type VertexSelection,
} from "./selection.js";
import { meshViews, type SceneMeshViews, ViewGuard } from "./views.js";
import { WasmScene } from "./wasm/fast_mesh_wasm.js";
import {
  checkBooleanArg,
  checkNonNegativeArg,
  checkU32Arg,
  cloudBuffer,
  cloudOrigin,
  decodeCollisionRule,
  decodeCollisionStepReport,
  decodeContourSlices,
  decodeDrainHoleReport,
  decodeFaceEditReport,
  decodeFfdLattice,
  decodeFitPrimitiveReport,
  decodeFreeformReport,
  decodeHollowReport,
  decodePlaceMeshReport,
  decodePlacement15,
  encodeCollisionRule,
  normalizeAlignToPrimitiveArgs,
  normalizeArapArgs,
  normalizeBuildFfdLatticeArgs,
  normalizeCollisionRule,
  normalizeDrainHoleArgs,
  normalizeFfdArgs,
  normalizeFitPrimitiveArgs,
  normalizeGrowShrinkArgs,
  normalizeHollowArgs,
  normalizeKelvinletArgs,
  normalizePlaceMeshArgs,
  normalizePlacementInputArgs,
  normalizeReconstructArgs,
  normalizeScreenSelectArgs,
  normalizeSelectInSphereArgs,
  normalizeSelectSmallIslandsArgs,
  normalizeSliceContoursArgs,
  normalizeSliceContourStackArgs,
  normalizeU32Selection,
  normalizeVertexMaskSelectArgs,
  normalizeXpbdArgs,
  type AdjacencyKind,
  type ArapOptions,
  type CollisionRule,
  type CollisionRuleInput,
  type CollisionStepReport,
  type ContourSlice,
  type DrainHoleOptions,
  type DrainHoleReport,
  type FaceEditReport,
  type FaceSelectionNormalCone,
  type FfdBasisInput,
  type FfdLatticeData,
  type FfdOptions,
  type FitPrimitiveOptions,
  type FittedPrimitive,
  type FittedPrimitiveReport,
  type FreeformReport,
  type HollowOptions,
  type HollowReport,
  type KelvinletOptions,
  type PackedPointCloud,
  type PlaceMeshOptions,
  type PlaceMeshReport,
  type ScreenSelectionShape,
  type ScreenSelectOptions,
  type SplitFacesReport,
  type SurfaceReconstructOptions,
  type XpbdOptions,
} from "./wave6.js";

export type { Range } from "./changes.js";
export type { MeshViews, SceneMeshViews } from "./views.js";
export {
  DEFAULT_COLLISION_RULE,
  packPointCloud,
  unpackPointCloud,
  type AdjacencyKind,
  type ArapAnchorInput,
  type ArapHandleInput,
  type ArapOptions,
  type ArapSolver,
  type ArapWeights,
  type CollisionDistanceBackend,
  type CollisionMode,
  type CollisionPairOutcome,
  type CollisionRole,
  type CollisionRule,
  type CollisionRuleInput,
  type CollisionStepReport,
  type ContourExportFormat,
  type ContourLoop,
  type ContourSlice,
  type CutTrigger,
  type DrainHoleOptions,
  type DrainHoleReport,
  type FaceEditReport,
  type FaceSelectionNormalCone,
  type FfdBasis,
  type FfdBasisInput,
  type FfdFrameData,
  type FfdLattice,
  type FfdLatticeData,
  type FfdOptions,
  type FfdOutsideMode,
  type FitPrimitiveOptions,
  type FittedPrimitive,
  type FittedPrimitiveReport,
  type FreeformProtection,
  type FreeformReport,
  type FreeformScope,
  type HollowBackend,
  type HollowOptions,
  type HollowReport,
  type KelvinletLoad,
  type KelvinletOptions,
  type KelvinletScale,
  type MaterialMemory,
  type OutlierReport,
  type PackedPointCloud,
  type ParsePointCloudOptions,
  type PlaceMeshOptions,
  type PlaceMeshReport,
  type PlaceMode,
  type PlaceTransform,
  type PlaceUpAxis,
  type PointCloudFilterResult,
  type PointCloudFormat,
  type PrimitiveKind,
  type PrimitiveKindInput,
  type ScreenSelectionShape,
  type ScreenSelectOptions,
  type SoftDeformSolver,
  type SplitFacesReport,
  type SurfaceReconstructMethod,
  type SurfaceReconstructOptions,
  type XpbdHandleInput,
  type XpbdOptions,
  type XpbdPinInput,
} from "./wave6.js";
export {
  parsePointCloudBytes,
  parsePointCloudText,
  pointCloudEstimateNormals,
  pointCloudRor,
  pointCloudSor,
  pointCloudVoxelDownsample,
  sliceContoursExport,
} from "./wave6-wasm.js";
export type {
  BrushSelect,
  ComponentSelect,
  IsolateReport,
  LassoSelect,
  SelectSpec,
  VertexSelection,
} from "./selection.js";
// Wasm-free, so the Worker client can use them without the wasm glue.
export { FieldHandle, MeshHandle, rotationMatrix, SectionHandle } from "./handles.js";

/** The id behind a handle and the scene it belongs to. Kept here, not on the handle. */
interface HandleId {
  scene: Scene;
  index: number;
  generation: number;
}

/**
 * The `WasmScene` class new scenes wrap: the single-threaded glue's, unless
 * the Worker entry started the threaded glue ({@link useWasmScene}).
 */
let RawScene: typeof WasmScene = WasmScene;

/**
 * Internal (the Worker entry): makes later scenes from `ctor`, the
 * `WasmScene` of the glue it initialised (the threaded one on cross-origin
 * isolated pages). Pair it with `setMemory` for that glue's memory.
 */
export function useWasmScene(ctor: typeof WasmScene): void {
  RawScene = ctor;
}

/** Internal: the `WasmScene` class new scenes wrap ({@link useWasmScene}), for its statics. */
export function activeWasmScene(): typeof WasmScene {
  return RawScene;
}

const meshIds = new WeakMap<MeshHandle, HandleId>();
const rawIds = new WeakMap<FieldHandle | SectionHandle, HandleId>();

export type * from "./scene-types.js";
import type {
  MeshChange,
  DragSession,
  DragOptions,
  AddMeshOptions,
  RemoveMeshOptions,
  SceneOptions,
  RayHit,
  RaycastOptions,
  ClosestHit,
  ClosestPointOptions,
  MeshDistance,
  Contact,
  FindContactsOptions,
  SignMode,
  DistanceFieldDesc,
  ThicknessFieldDesc,
  CurvatureFieldDesc,
  FieldStatus,
  Rgba,
  Colormap,
  OutOfRange,
  ColorRule,
  SectionPlane,
  SectionDesc,
  SectionContour,
  SectionResult,
  SectionGap,
  EditRef,
  EditOp,
  EditResult,
  LoopId,
  BoundaryLoop,
  MeshComponent,
  Analysis,
  MeasureResult,
  AnalyzeOptions,
  InflateMethod,
  SmoothMethod,
  GrabMethod,
  FlattenMode,
  ClayProfile,
  TwistMethod,
  OffsetAlgorithm,
  SurfaceFilter,
  Symmetry,
  SculptOp,
  AutoRepairPreset,
  SelfIntersectionMode,
  ManifoldOptions,
  SelfIntersectOptions,
  SliverOptions,
  RepairOp,
  WeldReport,
  DegenerateReport,
  RemoveReport,
  OrientReport,
  FilledLoop,
  FillReport,
  VertexProtection,
  InflateReport,
  SmoothReport,
  FlattenReport,
  CreaseReport,
  ClayReport,
  TwistReport,
  CaptureStrokeReport,
  SurfaceRemeshMode,
  SurfaceRemeshReport,
  RemeshReport,
  StretchReport,
  CaptureRestReport,
  BridgeReport,
  GrabReport,
  RelaxReport,
  OffsetReport,
  ShellReport,
  SimplifyReport,
  SubdivideReport,
  ManifoldReport,
  SelfIntersectReport,
  SliverReport,
  JoinOptions,
  JoinReport,
  RegisterOptions,
  RegisterNotApplied,
  RegisterMotion,
  RegisterStatus,
  RegisterResult,
  CutOptions,
  CutReport,
  BooleanOp,
  BooleanMethod,
  BooleanOptions,
  CsgNode,
  TrimCurveOptions,
  TrimReport,
  OverhangOptions,
  OverhangReport,
  QualityMetric,
  TriangleQualityOptions,
  QualityReport,
  DeviationOptions,
  DeviationStats,
  GeodesicMethod,
  GeodesicOptions,
  SurfacePathPoint,
  SurfacePathOptions,
  LandmarkPair,
  LandmarkAlignment,
  CoarseAlignMethod,
  IcpObjective,
  RegistrationOptions,
  RegistrationReport,
  SymmetryPlaneReport,
  FillContinuity,
  FillHolesContinuityOptions,
  FillContinuityStats,
  PartialBridgeOptions,
  BridgeStats,
  DyntopoMode,
  DyntopoOptions,
  DyntopoReport,
  DyntopoDabReport,
  SculptBrushOp,
  AutoRepairRequest,
  AutoRepairReport,
  SculptReport,
  SculptReportOf,
  RepairReport,
  RepairReportOf,
} from "./scene-types.js";
import {
  AUTO_REPAIR_CODE,
  AUTO_REPAIR_PRESET_CODE,
  PROTECT_CODE,
  BRUSH_MODIFIERS_CODE,
  MODES,
  MODE_NAMES,
  modeCode,
  CULLS,
  SIGNS,
  PRESET_CODES,
  REGISTER_NOT_APPLIED,
  REGISTER_STATUSES,
  SELF_INTERSECTION_MODE_CODES,
  U32_LIMIT,
  codeIn,
  vec3At,
  invalid,
  meanStretch,
  encodeIds,
  opPositions,
  encodeEdit,
  optional,
  flagOf,
  optVoxelSize,
  optMaxVoxels,
  centerOf,
  encodeLoopId,
  isAutoRepair,
  optionalVec3,
  encodeProtect,
  encodeBrushModifiers,
  encodeRepair,
  Reader,
  decodeReport,
  decodeAutoReport,
  decodeAnalysis,
  toFloat64,
  toUint32,
  decodeFillContinuityStats,
  decodeDyntopoPatch,
} from "./scene-codec.js";

/** The scene's view of its active drag. */
interface ActiveDrag {
  /** The step depth right after the drag's `beginStep`. */
  depth: number;
  /** The mesh dragged. */
  mesh: MeshHandle;
  end(): void;
  /** Marks the drag over without touching the history (its step is gone). */
  abandon(): void;
  /** Applies a coalesced drag's pending pose, if it has one. */
  applyPending(): void;
}


/**
 * Stepped field updates of a scene (the scene crate's `field_step` API),
 * for the Worker engine only: not part of the public API, and not exported
 * from the package entries.
 *
 * - `setDefer(on)`: with `on`, the changes that would update the fields of
 *   `"eager"` meshes leave them due instead (adding a field still computes
 *   it at once).
 * - `step(points)`: advances the due fields by a budget of `points`
 *   (values, or about 32 times as many sign data elements, or 16 times as
 *   many triangle pairs of a near search), opening a unit of every due
 *   field first, or continuing the open unit. The call that finishes the
 *   last applies the unit and returns `"done"`, exactly as a one-shot update
 *   at the state it opened at; `"idle"`: nothing was due. Any other scene
 *   call that may change the scene drops an open unit. A field error throws
 *   and ends the unit (the failing fields stay due).
 * - `addDeferred(desc)`: adds a field like `addDistanceField`, computing
 *   nothing yet (no sign data either): it is due until stepped.
 * - `stepField(field, points)`: `step` for one field alone, opening a unit
 *   over it (dropping another open unit) or continuing its own; `"idle"`:
 *   the field is current.
 * - `withdraw(field)`: removes a field that was never computed, reporting
 *   nothing; `false` (nothing done) when it was computed or colours its mesh.
 * - `abandon()`: drops the open unit; its fields stay due.
 * - `meshes()`: the meshes of the open unit's fields, each once.
 */
interface FieldSteps {
  setDefer(on: boolean): void;
  step(points: number): "idle" | "pending" | "done";
  addDeferred(desc: DistanceFieldDesc): FieldHandle;
  stepField(field: FieldHandle, points: number): "idle" | "pending" | "done";
  withdraw(field: FieldHandle): boolean;
  abandon(): void;
  meshes(): MeshHandle[];
}

/** Set by `Scene`'s static block. */
let fieldStepsOf: (scene: Scene) => FieldSteps;

/** @internal The stepped field updates of `scene` (see {@link FieldSteps}); for the Worker engine. */
export function fieldSteps(scene: Scene): FieldSteps {
  return fieldStepsOf(scene);
}

/**
 * Meshes added in steps (the store crate's `MeshBuilder`, then the scene
 * crate's `MeshBuild`), for the Worker engine only: not part of the public
 * API.
 *
 * - `beginUpload(vertices, triangles, options)`: reserves a mesh outside
 *   the scene, as `addMesh` would add it; returns the build's token. The
 *   scene is unchanged until `finish`.
 * - `pushPositions(token, chunk)` / `pushIndices(token, chunk)` /
 *   `pushUvs(token, chunk)`: append a chunk of the inputs; the chunks must
 *   add up to the declared counts (UVs are optional: none, or 2 per vertex).
 * - `step(token, budget)`: builds about `budget` more units: first the
 *   store (vertices or triangles), then the BVH (a triangle's box, or a
 *   triangle visited per tree level), then the vertex normals when they
 *   are on (4 triangles or 16 vertices a unit); `true` once built. The
 *   upload must be complete first. A failed build throws and is dropped.
 * - `buffers(token)`: views of the build's render buffers (normals `null`
 *   until built or when off): what `views(mesh)` will show once it is
 *   added, until the mesh changes. Valid until the next call that may
 *   allocate, like any view. Throws until the store is built.
 * - `finish(token)`: adds the mesh (finishing its store, BVH and normals
 *   first), exactly as `addMesh` with the same inputs would, and returns
 *   its handle.
 * - `stamp(mesh)`: the mesh's content stamp, which goes up whenever its
 *   positions, triangles or normals change (undo and redo included).
 * - `drop(token)`: forgets a build; nothing is added.
 */
interface MeshAdds {
  beginUpload(vertices: number, triangles: number, options?: AddMeshOptions): number;
  pushPositions(token: number, chunk: Float64Array): void;
  pushIndices(token: number, chunk: Uint32Array): void;
  pushUvs(token: number, chunk: Float32Array): void;
  step(token: number, budget: number): boolean;
  buffers(token: number): { positions: Float32Array; normals: Float32Array | null; indices: Uint32Array };
  finish(token: number): MeshHandle;
  stamp(mesh: MeshHandle): number;
  drop(token: number): void;
}

/** Set by `Scene`'s static block. */
let meshAddsOf: (scene: Scene) => MeshAdds;


/** @internal The stepped mesh adds of `scene` (see {@link MeshAdds}); for the Worker engine. */
export function meshAdds(scene: Scene): MeshAdds {
  return meshAddsOf(scene);
}

/**
 * Geodesic queries in steps (the scene crate's `GeodesicJob`), for the
 * Worker engine only: not part of the public API.
 *
 * - `begin(mesh, sources, options)`: starts `geodesicDistances` with the
 *   same arguments (the signal aside), computing nothing yet; returns the
 *   query's token.
 * - `step(token, work)`: computes over about `work` more elements of the
 *   mesh, at least one pass over it or one iteration of a solve; `true` once
 *   the distances are ready. A query that fails throws and is dropped, as
 *   when its mesh changed meanwhile.
 * - `finish(token)`: the distances, as `geodesicDistances` gives them.
 * - `drop(token)`: forgets a query.
 */
interface GeodesicSteps {
  begin(mesh: MeshHandle, sources: number | readonly number[], options?: GeodesicOptions): number;
  step(token: number, work: number): boolean;
  finish(token: number): Float32Array;
  drop(token: number): void;
}

/** Set by `Scene`'s static block. */
let geodesicStepsOf: (scene: Scene) => GeodesicSteps;

/** @internal The stepped geodesic queries of `scene` (see {@link GeodesicSteps}); for the Worker engine. */
export function geodesicSteps(scene: Scene): GeodesicSteps {
  return geodesicStepsOf(scene);
}

/**
 * Taking back the last edits of the open history step, for the Worker engine
 * only: not part of the public API.
 *
 * - `mark()`: remembers where the open step stands, instead of where it was
 *   marked before.
 * - `revertToMark()`: reverts what it got since, latest first; the step stays
 *   open with the rest, and a stroke of the mark goes on. Only edits may have
 *   been made since. Throws `STEP_NOT_OPEN` when none is open.
 */
interface OpenStep {
  mark(): void;
  revertToMark(): void;
}

/** Set by `Scene`'s static block. */
let openStepOf: (scene: Scene) => OpenStep;

/** @internal The open history step of `scene` (see {@link OpenStep}); for the Worker engine. */
export function openStep(scene: Scene): OpenStep {
  return openStepOf(scene);
}

/**
 * A scene of editable meshes. Create it after `await init()`; release it with
 * {@link Scene.free} or a `using` declaration (otherwise it is freed when
 * garbage collected).
 *
 * Render views ({@link Scene.views}) point into WebAssembly memory and are
 * only valid until the next scene call that may allocate or move buffers: a
 * kept view may read other data or be empty. Re-acquire them after every
 * scene call; see {@link MeshViews}.
 */
export class Scene implements SceneLike {
  #raw: WasmScene | undefined;
  readonly #guard: ViewGuard | undefined;
  /** Handles by `"index:generation"`, of live meshes and of those undo or redo can bring back. */
  readonly #meshes = new Map<string, MeshHandle>();
  /** A handle in `#meshes` may be of a mesh the history has dropped since. */
  #prune = false;
  /** Handles of meshes removed since the last `takeChanges`, for their removal records. */
  readonly #removed = new Map<string, MeshHandle>();
  /** The rule each coloured mesh was last given by `setColoring`. */
  readonly #rules = new WeakMap<MeshHandle, ColorRule>();
  /**
   * Field and section handles by raw id, kept for the scene's lifetime (raw
   * ids are never reused), so change records reporting a removed field or
   * section give back the handle the caller holds.
   */
  readonly #fields = new Map<number, FieldHandle>();
  readonly #sections = new Map<number, SectionHandle>();
  readonly #listeners = new Set<(changes: MeshChange[]) => void>();
  readonly #permanentListeners = new Set<PermanentListener>();
  /** The application's entries in the history. */
  readonly #entries = new EntryBook();
  /** The latest entry's `coalesce` and the number the engine knows it by. */
  #coalesce: { key: string; id: number } = { key: "", id: 0 };
  /** A {@link Scene.#settleHistory} is queued on a microtask. */
  #settleQueued = false;
  /** History step nesting depth, mirrored from the calls made through this class. */
  #stepDepth = 0;
  #drag: ActiveDrag | undefined;

  /**
   * Callable repair domain (`scene.repair(mesh, op)` and `scene.repair.<method>(...)`).
   */
  readonly repair: SyncRepairDomain = createRepairDomain({
    repair: ((mesh: MeshHandle, op: RepairOp | readonly RepairOp[] | AutoRepairRequest) =>
      this.#runRepair(mesh, op)) as RepairBackend<false>["repair"],
    analyze: (mesh, options) => this.analyze(mesh, options),
    join: (target, source, options) => this.join(target, source, options),
    fillHoleContinuity: (mesh, loopIndex, options) => this.fillHoleContinuity(mesh, loopIndex, options),
    fillAllHolesContinuity: (mesh, options) => this.fillAllHolesContinuity(mesh, options),
    bridgePartialArcs: (mesh, loopA, loopB, options) => this.bridgePartialArcs(mesh, loopA, loopB, options),
    selectFacesScreen: (mesh, shape, options) => this.selectFacesScreen(mesh, shape, options),
    selectFacesInSphere: (mesh, center, radius, normalCone) =>
      this.selectFacesInSphere(mesh, center, radius, normalCone),
    selectByCreaseAngle: (mesh, seedTri, maxDihedralRad) =>
      this.selectByCreaseAngle(mesh, seedTri, maxDihedralRad),
    selectConnectedShell: (mesh, seedTri) => this.selectConnectedShell(mesh, seedTri),
    selectSmallFaceIslands: (mesh, maxFaceCount, maxArea) =>
      this.selectSmallFaceIslands(mesh, maxFaceCount, maxArea),
    growFaceSelection: (mesh, selectedTris, rings, adjacency) =>
      this.growFaceSelection(mesh, selectedTris, rings, adjacency),
    shrinkFaceSelection: (mesh, selectedTris, rings, adjacency) =>
      this.shrinkFaceSelection(mesh, selectedTris, rings, adjacency),
    fillSelectionHoles: (mesh, selectedTris, maxHoleTris) =>
      this.fillSelectionHoles(mesh, selectedTris, maxHoleTris),
    smoothSelectionBoundary: (mesh, selectedTris, iterations) =>
      this.smoothSelectionBoundary(mesh, selectedTris, iterations),
    faceSelectionToVertexMask: (mesh, selectedTris) => this.faceSelectionToVertexMask(mesh, selectedTris),
    vertexMaskToFaceSelection: (mesh, mask, threshold, requireAllVertices) =>
      this.vertexMaskToFaceSelection(mesh, mask, threshold, requireAllVertices),
    deleteSelectedFaces: (mesh, selectedTris) => this.deleteSelectedFaces(mesh, selectedTris),
    extractSelectedFaces: (mesh, selectedTris, options) => this.extractSelectedFaces(mesh, selectedTris, options),
    splitSelectedFaces: (mesh, selectedTris, options) => this.splitSelectedFaces(mesh, selectedTris, options),
  });

  /**
   * Callable sculpt domain (`scene.sculpt(mesh, op)` and `scene.sculpt.<method>(...)`).
   */
  readonly sculpt: SyncSculptDomain = createSculptDomain({
    sculpt: ((mesh: MeshHandle, op: SculptOp | readonly SculptOp[]) =>
      this.#runRepair(mesh, op as RepairOp)) as SculptBackend<false>["sculpt"],
    verticesInSphere: (mesh, center, radius) => this.verticesInSphere(mesh, center, radius),
    beginStep: () => this.beginStep(),
    endStep: () => this.endStep(),
    cancelStep: () => this.cancelStep(),
    applyDyntopo: (mesh, center, radius, options, pinned) =>
      this.applyDyntopo(mesh, center, radius, options, pinned),
    dyntopoDab: (mesh, dab, options, protection) => this.dyntopoDab(mesh, dab, options, protection),
  });

  /** Remesh, simplification, subdivision, and volumetric reconstruction domain. */
  readonly remesh: SyncRemeshDomain = createRemeshDomain({
    repair: ((mesh: MeshHandle, op: RepairOp) => this.#runRepair(mesh, op)) as RemeshBackend<false>["repair"],
  });

  /** Callable boolean, cutting, trimming, offsetting, and shell domain. */
  readonly boolean: SyncBooleanDomain = createBooleanDomain({
    isAsync: false,
    repair: ((mesh: MeshHandle, op: RepairOp) => this.#runRepair(mesh, op)) as RemeshBackend<false>["repair"],
    boolean: (target, source, op, options) => this.#runBoolean(target, source, op, options),
    booleanBatch: (meshesOrTree, treeOrOptions, maybeOptions) =>
      Array.isArray(meshesOrTree)
        ? this.booleanBatch(meshesOrTree, treeOrOptions as CsgNode, maybeOptions)
        : this.booleanBatch(meshesOrTree as CsgNode, treeOrOptions as BooleanOptions | undefined),
    cutByPlane: (mesh, plane, options) => this.cutByPlane(mesh, plane, options),
    trimByCurve: (mesh, optionsOrCurve, maybeOptions) =>
      Array.isArray(optionsOrCurve)
        ? this.trimByCurve(mesh, optionsOrCurve, maybeOptions)
        : this.trimByCurve(mesh, optionsOrCurve as TrimCurveOptions),
    hollowMesh: (mesh, options) => this.hollowMesh(mesh, options),
    punchDrainHole: (mesh, options) => this.punchDrainHole(mesh, options),
    placeMesh: (target, stamp, options) => this.placeMesh(target, stamp, options),
  });

  /** Surface deformation and vertex-protection domain. */
  readonly deform: SyncDeformDomain = createDeformDomain({
    sculpt: ((mesh: MeshHandle, op: SculptOp) =>
      this.#runRepair(mesh, op as RepairOp)) as DeformBackend<false>["sculpt"],
    buildFfdLattice: (mesh, dims, basis, padding) => this.buildFfdLattice(mesh, dims, basis, padding),
    applyFfd: (mesh, options) => this.applyFfd(mesh, options),
    applyArap: (mesh, options) => this.applyArap(mesh, options),
    applyKelvinlet: (mesh, options) => this.applyKelvinlet(mesh, options),
    applyXpbd: (mesh, options) => this.applyXpbd(mesh, options),
  });

  /** Defect analysis, metrology, queries, printability/quality/geodesic fields, paths, and section inspection domain. */
  readonly inspect: SyncInspectDomain = createInspectDomain({
    analyze: (mesh, options) => this.analyze(mesh, options),
    measure: (mesh) => this.measure(mesh),
    bounds: (mesh) => this.bounds(mesh),
    raycast: (origin, direction, options) => this.raycast(origin, direction, options),
    closestPoint: (point, options) => this.closestPoint(point, options),
    meshDistance: (a, b, options) => this.meshDistance(a, b, options),
    intersects: (a, b) => this.intersects(a, b),
    selfIntersectingTriangles: (mesh) => this.selfIntersectingTriangles(mesh),
    findContacts: (options) => this.findContacts(options),
    overhangs: (mesh, options) => this.overhangs(mesh, options),
    triangleQuality: (mesh, metricOrOptions, sliverThreshold) =>
      this.triangleQuality(mesh, metricOrOptions, sliverThreshold),
    meshDeviation: (source, target, options) => this.meshDeviation(source, target, options),
    geodesicDistances: (mesh, sources, options) => this.geodesicDistances(mesh, sources, options),
    releaseGeodesics: () => this.releaseGeodesics(),
    shortestSurfacePath: (mesh, sources, targetVertex, options) =>
      this.shortestSurfacePath(mesh, sources, targetVertex, options),
    addDistanceField: (desc) => this.addDistanceField(desc),
    addThicknessField: (desc) => this.addThicknessField(desc),
    addCurvatureField: (desc) => this.addCurvatureField(desc),
    removeField: (field) => this.removeField(field),
    fieldValues: (field) => this.fieldValues(field),
    fieldNearest: (field) => this.fieldNearest(field),
    fieldStatus: (field) => this.fieldStatus(field),
    fieldTargetStatus: (field) => this.fieldTargetStatus(field),
    setColoring: (mesh, rule) => this.setColoring(mesh, rule),
    coloring: (mesh) => this.coloring(mesh),
    addSection: (desc) => this.addSection(desc),
    setSectionPlane: (section, plane) => this.setSectionPlane(section, plane),
    sectionPlane: (section) => this.sectionPlane(section),
    setSectionMeshes: (section, meshes) => this.setSectionMeshes(section, meshes),
    setSectionFill: (section, fill) => this.setSectionFill(section, fill),
    removeSection: (section) => this.removeSection(section),
    section: (section, mesh) => this.section(section, mesh),
    sectionGap: (section, a, b) => this.sectionGap(section, a, b),
    updateSections: () => this.updateSections(),
    fitPrimitive: (mesh, options) => this.fitPrimitive(mesh, options),
    alignToFittedPrimitive: (mesh, primitive, targetAxis, targetOrigin) =>
      this.alignToFittedPrimitive(mesh, primitive, targetAxis, targetOrigin),
    sliceContours: (mesh, origin, normal) => this.sliceContours(mesh, origin, normal),
    sliceContourStack: (mesh, origin, normal, spacing, count) =>
      this.sliceContourStack(mesh, origin, normal, spacing, count),
    reconstructPointCloud: (cloud, options) => this.reconstructPointCloud(cloud, options),
  });

  /** Rigid registration, landmark SVD, multi-stage alignment, and symmetry detection domain. */
  readonly align: SyncAlignDomain = createAlignDomain({
    register: (moving, fixed, options) => this.register(moving, fixed, options),
    alignByLandmarks: (moving, fixed, pairs, allowScaling) =>
      this.alignByLandmarks(moving, fixed, pairs, allowScaling),
    registerMultistage: (moving, fixed, options) => this.registerMultistage(moving, fixed, options),
    detectSymmetryPlane: (mesh) => this.detectSymmetryPlane(mesh),
  });

  constructor(options: SceneOptions = {}) {
    ensureInitialized("new Scene()");
    const budget = options.historyBudget === undefined ? undefined : checkHistoryBudget(options.historyBudget);
    const raw = call(() => new RawScene());
    this.#raw = raw;
    if (budget !== undefined) {
      call(() => raw.set_history_budget(budget));
    }
    this.#guard = options.debug ? new ViewGuard() : undefined;
    finalizer.register(this, this.#raw, this);
  }

  /** Releases the scene and everything in it. Later calls throw `INVALID_ARGUMENT`; calling it again does nothing. */
  free(): void {
    const raw = this.#raw;
    if (raw === undefined) {
      return;
    }
    this.#raw = undefined;
    this.#guard?.bump();
    this.#drag = undefined;
    this.#entries.dropAll();
    finalizer.unregister(this);
    release(raw);
  }

  /** Same as {@link Scene.free}, for `using scene = new Scene()`. */
  [Symbol.dispose](): void {
    this.free();
  }

  /** The live raw scene, for a call that may allocate or move buffers. */
  #scene(): WasmScene {
    const s = this.#peek();
    this.#guard?.bump();
    if (!this.#settleQueued && (this.#permanentListeners.size > 0 || this.#entries.size > 0)) {
      // Whatever the call records or drops, the app hears of it soon.
      this.#settleQueued = true;
      queueMicrotask(() => {
        this.#settleQueued = false;
        try {
          this.#settleHistory();
        } catch {
          // A poisoned instance: nothing more to tell.
        }
      });
    }
    return s;
  }

  /** Tells the application's entries and the listeners what the history did since the last call. */
  #settleHistory(): void {
    const s = this.#raw;
    if (s === undefined) {
      return;
    }
    // Before any callback, which may use the scene.
    let permanent: PermanentStep[] = [];
    if (call(() => s.has_permanent())) {
      this.#guard?.bump();
      const msg = call(() => s.take_permanent());
      permanent = decodePermanent(msg, (index, generation) => {
        const key = `${index}:${generation}`;
        return this.#meshes.get(key) ?? this.#removed.get(key);
      });
    }
    // One at a time: what a callback undoes itself comes after the rest.
    while (this.#raw === s) {
      const event = call(() => s.next_entry_event());
      if (event < 0) {
        break;
      }
      this.#entries.tell(Math.floor(event / 4), ENTRY_EVENTS[event % 4]);
    }
    tellPermanent(this.#permanentListeners, permanent);
  }

  /** The live raw scene, for a read-only call that leaves every view valid. */
  #peek(): WasmScene {
    if (this.#raw === undefined) {
      throw invalid("scene is freed");
    }
    return this.#raw;
  }

  /** The live mesh id of a handle of this scene. */
  #id(mesh: MeshHandle): HandleId {
    this.#peek();
    const id = meshIds.get(mesh);
    if (id === undefined) {
      throw invalid("not a mesh handle");
    }
    if (id.scene !== this) {
      throw invalid("mesh handle belongs to another scene");
    }
    return id;
  }

  #meshHandle(index: number, generation: number): MeshHandle {
    const key = `${index}:${generation}`;
    let h = this.#meshes.get(key) ?? this.#removed.get(key);
    if (h === undefined) {
      h = new MeshHandle();
      meshIds.set(h, { scene: this, index, generation });
      this.#meshes.set(key, h);
    }
    return h;
  }

  #rawHandle<H extends FieldHandle | SectionHandle>(
    map: Map<number, H>,
    make: () => H,
    raw: number,
  ): H {
    let h = map.get(raw);
    if (h === undefined) {
      h = make();
      rawIds.set(h, { scene: this, index: raw, generation: 0 });
      map.set(raw, h);
    }
    return h;
  }

  /** The raw id of a field or section handle of this scene. */
  #rawId(handle: FieldHandle | SectionHandle, kind: typeof FieldHandle | typeof SectionHandle): number {
    this.#peek();
    const what = kind === FieldHandle ? "field" : "section";
    const id = handle instanceof kind ? rawIds.get(handle) : undefined;
    if (id === undefined) {
      throw invalid(`not a ${what} handle`);
    }
    if (id.scene !== this) {
      throw invalid(`${what} handle belongs to another scene`);
    }
    return id.index;
  }

  #field(field: FieldHandle): number {
    return this.#rawId(field, FieldHandle);
  }

  #section(section: SectionHandle): number {
    return this.#rawId(section, SectionHandle);
  }

  /** Meshes as the binding's flat `[index, generation, ...]` list. */
  #flatIds(meshes: readonly MeshHandle[]): Uint32Array {
    if (!Array.isArray(meshes)) {
      throw invalid("meshes must be an array of mesh handles");
    }
    const out = new Uint32Array(meshes.length * 2);
    meshes.forEach((m, k) => {
      const { index, generation } = this.#id(m);
      out[2 * k] = index;
      out[2 * k + 1] = generation;
    });
    return out;
  }

  /** `[origin, normal]` as the binding's 6 numbers. */
  #plane(plane: SectionPlane): Float64Array {
    if (plane?.origin?.length !== 3 || plane.normal?.length !== 3) {
      throw invalid("plane needs a 3-number origin and normal");
    }
    return Float64Array.from([...plane.origin, ...plane.normal]);
  }

  // ---- Meshes ----

  /**
   * Adds a mesh from world positions. They are stored as `p − origin` in
   * `f32` (see {@link AddMeshOptions.origin}); the placement starts as the
   * identity, so {@link Scene.matrix4} maps the local coordinates back to
   * where they were given.
   *
   * @throws `INVALID_ARGUMENT` for bad lengths or options (`uvs` not 2 finite
   * values per vertex included), `INVALID_INDEX` for an index out of range.
   */
  addMesh(positions: Positions64, indices: Indices, options: AddMeshOptions = {}): MeshHandle {
    const s = this.#scene();
    const mode = modeCode(options.mode ?? "eager");
    const origin = options.origin === undefined ? undefined : Float64Array.from(options.origin);
    const p = toFloat64(positions);
    const i = toUint32(indices);
    const normals = options.normals ?? true;
    const uvs =
      options.uvs === undefined || options.uvs instanceof Float32Array ? options.uvs : Float32Array.from(options.uvs);
    const id = call(() => {
      if (options.undoable === true) {
        return s.add_mesh_undoable(p, i, uvs, origin, mode, normals);
      }
      return uvs === undefined
        ? s.add_mesh(p, i, origin, mode, normals)
        : s.add_mesh_with_uvs(p, i, uvs, origin, mode, normals);
    });
    return this.#meshHandle(id[0], id[1]);
  }

  /**
   * Removes a mesh. Its handle then gives `UNKNOWN_MESH`. An active drag of
   * the mesh is ended first, closing its step; the mesh's history entries
   * (the drag's included) are then dropped with it.
   *
   * With `undoable` the removal is an undo step (or part of the open one)
   * and the history stays: {@link Scene.undo} brings the mesh back with the
   * same handle, its data, placement, display (normals, colouring), the
   * fields on it and its collision rules (a rule once both its meshes are
   * back). Nothing is copied, whatever the mesh's size. What belongs to other
   * meshes is cut as by any removal and does not come back: fields on other
   * meshes measured to it, and its section entries. The kept mesh counts
   * against the history's memory budget, and is freed once the history drops
   * the step (see {@link Scene.isRestorable}). A removal larger than the
   * whole budget is permanent: {@link Scene.removalBytes} tells before,
   * {@link Scene.onPermanent} after.
   */
  removeMesh(mesh: MeshHandle, options: RemoveMeshOptions = {}): void {
    const { index, generation } = this.#id(mesh);
    // A drag of this mesh ends first, recording its moves as one step.
    if (this.#drag?.mesh === mesh) {
      this.#drag.end();
    }
    if (options.undoable === true) {
      // Its handle stays known, for the way back.
      call(() => this.#scene().remove_mesh_undoable(index, generation));
      this.#settleHistory();
      this.#prune = true;
      return;
    }
    call(() => this.#scene().remove_mesh(index, generation));
    const key = `${index}:${generation}`;
    this.#meshes.delete(key);
    this.#removed.set(key, mesh);
    this.#settleHistory();
  }

  /** Whether the scene has `mesh`: `false` once it is removed, or its add is undone. */
  has(mesh: MeshHandle): boolean {
    const { index, generation } = this.#id(mesh);
    return this.#peek().has_mesh(index, generation);
  }

  /**
   * Whether undo or redo can still bring back `mesh`: it was removed with
   * `undoable`, or its undoable add was undone, and the history has not
   * dropped the step (its memory budget, {@link Scene.clearHistory}, or a
   * new step after an undone add). `false` for a mesh in the scene.
   */
  isRestorable(mesh: MeshHandle): boolean {
    const { index, generation } = this.#id(mesh);
    return this.#peek().is_restorable(index, generation);
  }

  /**
   * About the bytes of history an undoable {@link Scene.removeMesh} of `mesh`
   * takes. One larger than {@link Scene.historyBudget} is permanent.
   *
   * @example
   * ```ts
   * if (scene.removalBytes(mesh) <= scene.historyBudget() || confirm("Remove for good?")) {
   *   scene.removeMesh(mesh, { undoable: true });
   * }
   * ```
   */
  removalBytes(mesh: MeshHandle): number {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#peek().removal_bytes(index, generation));
  }

  /**
   * Joins `source` into `target`: copies the source's geometry into the
   * target (keeping its world shape), bridges `options.loopA` to the copied
   * `options.loopB`, and removes the source. All of it is one undo step:
   * {@link Scene.undo} restores the target and brings the source back with
   * the same handle, as for {@link Scene.removeMesh} with `undoable` (what
   * comes back with it, and the memory it takes, are described there). A drag
   * of the source ends first, recording its moves as one step, so they
   * survive a failed join.
   *
   * @deprecated Use `scene.repair.join()` instead.
   * @throws `UNKNOWN_MESH` for a removed handle; `INVALID_ARGUMENT` for one
   * mesh twice or loops that cannot bridge; `STALE_LOOPS` for a loop that is
   * not there. A failed join changes nothing.
   */
  join(target: MeshHandle, source: MeshHandle, options: JoinOptions): JoinReport {
    const ta = this.#id(target);
    const sb = this.#id(source);
    const loops: number[] = [];
    encodeLoopId(options.loopA, loops);
    encodeLoopId(options.loopB, loops);
    const maxEdges = optional(options.maxEdges, "maxEdges");
    // A drag of the source ends first, recording its moves as one step.
    if (this.#drag?.mesh === source) {
      this.#drag.end();
    }
    const r = call(() =>
      this.#scene().join(ta.index, ta.generation, sb.index, sb.generation, Uint32Array.from(loops), maxEdges),
    );
    this.#settleHistory();
    // Its handle stays known, for the way back.
    this.#prune = true;
    return { verticesAdded: r[0], trianglesAdded: r[1], bridgeTrianglesAdded: r[2] };
  }

  /**
   * Cuts `mesh` with a world `plane`: the `+` side
   * (`signedDistance >= 0`) stays on the mesh and the `-` side is added as
   * a new mesh with the same placement, so the world shape is kept.
   * Cutting a closed mesh with `cap` (the default) yields two closed
   * meshes, capped with flat, unfaired patches. On a mesh with UVs, closed
   * means closed by exact position, so seams count as closed: the cap's UVs
   * come from the rim and blend across a seam. A rim that runs into a real
   * boundary of an open mesh stays open. A mesh without UVs is read by vertex
   * index, so its split vertices are such a boundary: weld it first.
   *
   * The cut and the added mesh are one undo step: undo restores the mesh
   * and removes the added one, redo brings it back with the same handle.
   *
   * @deprecated Use `scene.boolean.cut()` instead.
   * @throws `UNKNOWN_MESH` for a removed handle; `INVALID_ARGUMENT` when
   * the plane does not cut the mesh or a rim cannot be capped, as listed in
   * `docs/uv-channel.md`, for example a rim that closes by position with its
   * walls wound against each other. A failed cut changes nothing.
   */
  cutByPlane(mesh: MeshHandle, plane: SectionPlane, options?: CutOptions): CutReport {
    const { index, generation } = this.#id(mesh);
    const p = this.#plane(plane);
    const r = call(() => this.#scene().cut_by_plane(index, generation, p, options?.cap ?? true));
    return {
      kept: this.#meshHandle(r[0], r[1]),
      removed: this.#meshHandle(r[2], r[3]),
      keptTriangles: r[4],
      removedTriangles: r[5],
      capTriangles: r[6],
    };
  }

  /**
   * Combines `source` into `target` in the world: the union, subtraction
   * (`target` minus `source`) or intersection. Returns `target`, now
   * holding the result with its placement; `source` is unchanged.
   *
   * Both meshes must be closed and manifold. The boolean undoes in one
   * step. Combining a mesh with itself is a no-op for `"union"` and
   * `"intersect"`, and clears it for `"subtract"`.
   *
   * @throws `UNKNOWN_MESH` for a removed handle; `INVALID_ARGUMENT` for an
   * input that is not closed, manifold and consistently wound. A failed
   * boolean changes nothing.
   */
  #runBoolean(
    target: MeshHandle,
    source: MeshHandle,
    op: BooleanOp,
    options?: Omit<BooleanOptions, "op">,
  ): MeshHandle {
    const ta = this.#id(target);
    const sb = this.#id(source);
    const norm = normalizeBooleanArgs(op, options);
    const r =
      options === undefined
        ? call(() => this.#scene().boolean(ta.index, ta.generation, sb.index, sb.generation, BOOLEAN_OP_CODES[norm.op]))
        : call(() =>
            this.#scene().boolean_with_options(
              ta.index,
              ta.generation,
              sb.index,
              sb.generation,
              BOOLEAN_OP_CODES[norm.op],
              BOOLEAN_METHOD_CODES[norm.method],
              optional(norm.coplanarTolerance, "coplanarTolerance"),
              norm.snapSlivers,
              optional(norm.voxelPitch, "voxelPitch"),
              optional(norm.maxTriangles, "maxTriangles"),
            ),
          );
    return this.#meshHandle(r[0], r[1]);
  }

  /**
   * Evaluates an N-ary CSG tree over `meshes` (or handle-leaf nodes) and inserts
   * the resulting mesh into the scene at identity placement (one undo step). Its
   * {@link Scene.origin} is the centre of the bounds of the meshes used, so that it
   * is as precise far from the world origin as near it.
   */
  booleanBatch(meshes: readonly MeshHandle[], tree: CsgNode, options?: BooleanOptions): MeshHandle;
  booleanBatch(tree: CsgNode, options?: BooleanOptions): MeshHandle;
  booleanBatch(
    meshesOrTree: readonly MeshHandle[] | CsgNode,
    treeOrOptions?: CsgNode | BooleanOptions,
    maybeOptions?: BooleanOptions,
  ): MeshHandle {
    const { meshes, tree, options } = normalizeCsgBatchArgs(meshesOrTree, treeOrOptions, maybeOptions);
    const ids = this.#flatIds(meshes);
    const encodedTree = Float64Array.from(encodeCsgTree(tree));
    const r = call(() =>
      this.#scene().boolean_batch(
        ids,
        encodedTree,
        BOOLEAN_OP_CODES[options.op],
        BOOLEAN_METHOD_CODES[options.method],
        optional(options.coplanarTolerance, "coplanarTolerance"),
        options.snapSlivers,
        optional(options.voxelPitch, "voxelPitch"),
        optional(options.maxTriangles, "maxTriangles"),
      ),
    );
    return this.#meshHandle(r[0], r[1]);
  }

  /**
   * Adds the convex hull of `meshes` (one mesh or several) as a new mesh and
   * returns it with its counts. The hull is built from the vertices the
   * meshes' live triangles use; the meshes are not changed.
   *
   * The hull is exact (no tolerance): every vertex is inside it or on its
   * boundary, and it is convex, closed and wound outward, with no
   * degenerate triangle. Its vertices are input vertices, including every
   * corner. Duplicate, coplanar and collinear vertices are fine.
   *
   * When every mesh has the same placement (one mesh, say), the hull is built
   * in their own space and the new mesh gets that placement, so it moves
   * with them; with one origin too, its vertices are exactly theirs.
   * Otherwise it is built in world space at the identity placement.
   *
   * The new mesh is added as one undo step: {@link Scene.undo} removes it and
   * {@link Scene.redo} brings it back with the same handle.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for an empty list or when the
   *   vertices have no volume (all on one point, line or plane; the message
   *   says which), `UNKNOWN_MESH` for a removed mesh.
   */
  convexHull(meshes: MeshHandle | readonly MeshHandle[], options?: ConvexHullOptions): ConvexHullResult {
    const ids = this.#flatIds(hullMeshList(meshes));
    const normals = hullNormals(options);
    const r = call(() => this.#scene().convex_hull(ids, normals));
    return { mesh: this.#meshHandle(r[0], r[1]), ...decodeHullCounts(r) };
  }

  /**
   * Adds the convex hull of world `points` (flat positions or a packed point
   * cloud) as a new mesh at the identity placement, and returns it with its
   * counts. Exact and one undo step, as for {@link Scene.convexHull}.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for fewer than four points, a
   *   value that is not a finite number (or beyond `1e100`), or points without
   *   volume (all on one point, line or plane; the message says which).
   */
  convexHullOfPoints(points: ConvexHullPoints, options?: ConvexHullOptions): ConvexHullResult {
    const buf = hullPointsBuffer(points);
    const normals = hullNormals(options);
    const r = call(() => this.#scene().convex_hull_points(buf, normals));
    return { mesh: this.#meshHandle(r[0], r[1]), ...decodeHullCounts(r) };
  }

  /**
   * Fits a height map's frame to `meshes` (one mesh or several): an
   * orthographic image of square pixels looking along `options.direction`,
   * centred on the meshes, with their height range. `heightMap` samples it.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for an empty list, meshes
   *   without a triangle or without an extent across the direction, an option
   *   out of range, or an image over {@link MAX_HEIGHT_MAP_PIXELS};
   *   `UNKNOWN_MESH` for a removed mesh.
   */
  heightMapFrame(meshes: MeshHandle | readonly MeshHandle[], options?: HeightMapOptions): HeightMapFrame {
    const ids = this.#flatIds(heightMapMeshList(meshes));
    const values = Float64Array.from(encodeHeightMapOptions(options));
    return decodeHeightMapFrame(call(() => this.#scene().height_map_frame(ids, values)));
  }

  /**
   * An orthographic depth image of `meshes` (one mesh or several, in their
   * placements): the height of each pixel above the frame's zero plane, NaN
   * where no surface is seen. A pixel's ray runs through its centre and takes
   * the first surface within the frame's range (either side of a triangle);
   * a ray exactly through an edge or vertex takes the nearest of the triangles
   * meeting there, so a watertight mesh has no cracks.
   *
   * `frame` is a frame (from {@link Scene.heightMapFrame}, say), or the options
   * to fit one with. `rows` samples a band of the image's rows, `[first, end)`:
   * the bands of an image hold exactly what sampling it whole would, so a large
   * image can be taken in steps.
   *
   * `addHeightfield` with the heights, the frame's pixel size and
   * `heightMapPlacement(frame)` makes a relief that lies on the surface seen.
   *
   * @example
   * ```ts
   * const { frame, heights } = scene.heightMap(mesh, { direction: [0, 0, -1], resolution: 1024 });
   * ```
   * @throws {FastMeshError} `INVALID_ARGUMENT` for an empty list, an invalid
   *   frame, rows outside it, or as for {@link Scene.heightMapFrame};
   *   `UNKNOWN_MESH` for a removed mesh, `STALE_BVH` for a stale manual mesh.
   */
  heightMap(
    meshes: MeshHandle | readonly MeshHandle[],
    frame?: HeightMapFrame | HeightMapOptions,
    rows?: readonly [number, number],
  ): HeightMap {
    const ids = this.#flatIds(heightMapMeshList(meshes));
    let raw: Float64Array;
    if (isHeightMapFrame(frame)) {
      raw = Float64Array.from(encodeHeightMapFrame(frame));
    } else {
      const options = Float64Array.from(encodeHeightMapOptions(frame));
      raw = call(() => this.#scene().height_map_frame(ids, options));
    }
    const fitted = decodeHeightMapFrame(raw);
    const [first, end] = checkHeightMapRows(rows, fitted.height);
    const heights = call(() => this.#scene().height_map(ids, raw, first, end));
    return { frame: fitted, rows: [first, end], heights };
  }

  /**
   * Adds the relief of a grid of heights as a new mesh and returns it with its
   * counts: a closed, outward-wound solid from a flat base up to the heights,
   * with a vertex per sample at exactly its height (see `generateHeightfield`
   * for its frame). The buffers never leave the engine, so large reliefs cost
   * no copy on this side.
   *
   * The new mesh is added as one undo step: {@link Scene.undo} removes it and
   * {@link Scene.redo} brings it back with the same handle.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for fewer than 2 samples on a
   *   side, a wrong number of heights, a height that is infinite or not above
   *   `-base`, or an invalid placement; `OUT_OF_MEMORY` when the relief does
   *   not fit.
   */
  addHeightfield(field: Heightfield, options?: AddHeightfieldOptions): HeightfieldResult {
    const f = checkHeightfield(field);
    const p = checkHeightfieldPlacement(options);
    const values = encodeHeightfield(f);
    const rotation = Float64Array.from(p.rotation);
    const translation = Float64Array.from(p.translation);
    const scale = p.scale === undefined ? undefined : Float64Array.from(p.scale);
    const r = call(() =>
      this.#scene().add_heightfield(f.heights, f.width, f.height, values, rotation, translation, scale, p.normals),
    );
    return { mesh: this.#meshHandle(r[0], r[1]), vertices: r[2], triangles: r[3] };
  }

  /**
   * Smooths noise (from a scan, say) out of `mesh` while keeping its sharp
   * features, as one undo step: the face normals are filtered over their
   * neighbours, except across edges sharper than `featureAngle`, and the
   * vertices move to fit them. Flat faces become flat again and the edges
   * between them stay sharp. The triangles and UVs are kept.
   *
   * With `region` (a face selection), only those triangles are smoothed and
   * no vertex that another triangle uses moves. The report has the
   * surface's readouts before and after. Nothing is recorded when nothing
   * moves.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for an option out of range or
   *   a dead or out-of-range triangle in `region`, `UNKNOWN_MESH` for a
   *   removed mesh. Nothing changes then.
   */
  denoise(mesh: MeshHandle, options?: DenoiseOptions): DenoiseReport {
    const { index, generation } = this.#id(mesh);
    const o = checkDenoiseOptions(options);
    const raw = call(() =>
      this.#scene().denoise(
        index,
        generation,
        o.iterations ?? Number.NaN,
        o.strength ?? Number.NaN,
        o.featureAngle ?? Number.NaN,
        o.region,
      ),
    );
    return decodeDenoiseReport(raw);
  }

  /**
   * Improves `mesh`'s triangles without moving a vertex, as one undo step:
   * flips edges towards a Delaunay triangulation wherever that takes the
   * surface at most `dihedralLimit` degrees from what it was. Edges sharper
   * than the limit never flip, and the smallest corner angle never drops.
   * UVs are kept.
   *
   * With `region` (a face selection), only edges between two of its
   * triangles flip. The report has the surface's readouts before and after.
   * Nothing is recorded when nothing flips.
   *
   * @throws {FastMeshError} as {@link Scene.denoise}.
   */
  delaunayFlips(mesh: MeshHandle, options?: DelaunayFlipOptions): DelaunayFlipReport {
    const { index, generation } = this.#id(mesh);
    const o = checkDelaunayFlipOptions(options);
    const raw = call(() =>
      this.#scene().delaunay_flips(index, generation, o.dihedralLimit ?? Number.NaN, o.region),
    );
    return decodeDelaunayFlipReport(raw);
  }

  /**
   * Plans the voxel grid of {@link Scene.wrap} for the same meshes and
   * options without running it: its dimensions, voxel size, voxel count and
   * estimated memory, and whether it is within `maxVoxels`. Cheap (one pass
   * over the vertices), so it can follow a settings form.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for an empty list, bad options,
   *   meshes without triangles, or a voxel size that `f32` positions cannot
   *   resolve; `UNKNOWN_MESH` for a removed mesh. A grid over the limit is not
   *   an error here: it comes back with `fits: false`.
   */
  wrapPlan(meshes: MeshHandle | readonly MeshHandle[], options?: WrapGridOptions): WrapPlan {
    const ids = this.#flatIds(wrapMeshList(meshes));
    const values = encodeWrapOptions(checkWrapOptions(options));
    return decodeWrapPlan(call(() => this.#scene().wrap_plan(ids, values)));
  }

  /**
   * Wraps `meshes` (one mesh or several) in one closed envelope, added as a
   * new mesh, and returns it with its counts. A robust last resort for broken
   * scans and merged parts: the meshes may be open, holed, overlapping,
   * self-intersecting or wound either way, and are not changed.
   *
   * The envelope is closed, manifold, wound outward and free of
   * self-intersections. Gaps, slots and holes narrower than `gap` are closed,
   * and interior cavities are filled. Every vertex is within about half the
   * gap (and a voxel) of the meshes. It is built on a voxel grid: features
   * thinner than a voxel may be lost, and sharp edges are cut by up to a voxel,
   * less with `project`. A shell with a hole wider than the gap is open to the
   * outside, so its inside is not filled and its walls, with no thickness,
   * are lost: raise the gap over the hole. {@link Scene.wrapPlan} reports the
   * grid and its memory beforehand, and a grid over `maxVoxels` is refused.
   *
   * When every mesh has the same placement and it has no scale, the wrap is
   * built in their own space and the new mesh gets that placement; otherwise
   * it is built in world space at the identity placement. Lengths are world
   * units either way.
   *
   * The new mesh is added as one undo step: {@link Scene.undo} removes it and
   * {@link Scene.redo} brings it back with the same handle.
   *
   * At a million triangles this takes from about half a second to many
   * seconds, by detail and threads: use `WorkerScene.wrap` to keep the page
   * live.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for an empty list, bad options,
   *   a grid over `maxVoxels` (the message has its size and memory), or meshes
   *   that enclose no volume at this gap and voxel size (a flat sheet, or a
   *   shell with a hole wider than the gap); `UNKNOWN_MESH` for a removed mesh;
   *   `OUT_OF_MEMORY`.
   */
  wrap(meshes: MeshHandle | readonly MeshHandle[], options?: WrapOptions): WrapResult {
    const ids = this.#flatIds(wrapMeshList(meshes));
    const checked = checkWrapOptions(options);
    const r = call(() => this.#scene().wrap_meshes(ids, encodeWrapOptions(checked), checked.normals));
    return { mesh: this.#meshHandle(r[0], r[1]), ...decodeWrapCounts(r) };
  }

  /**
   * Conformatively imprints a world-space polyline onto `mesh`, and with
   * `closed: true` deletes the inside of the loop (or its outside, with
   * `deleteInside: false`), as one undo step.
   *
   * Only the component the curve lies on is imprinted and cut; every other one
   * stays as it is. A component is a set of triangles joined through shared
   * edges. On a mesh with UVs an edge also joins across a seam (two edges at
   * exactly the same positions), so the UV islands of one surface are one
   * component, and the curve and the cut cross from one to the next. Split
   * vertices on a mesh without UVs are a real border between components: weld
   * them first.
   *
   * All points must lie on one component: a curve with points on several
   * throws. Where components touch or coincide, a point lies on each of them.
   * When all points lie on several, the curve is on the one the first point
   * projects to, or else on the one with the smallest triangle id there.
   *
   * The inside of a loop is the side away from the component's open edges. On
   * a component with none (a closed one), or when every side reaches one, it
   * is the side with the smallest world area. A loop that separates nothing,
   * such as one around a torus's tube, deletes nothing: it is imprinted, and
   * {@link TrimReport.removedArea} is `0`.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for too few or non-finite
   *   points, or points on several components (nothing changes);
   *   `UNKNOWN_MESH` for a removed mesh.
   */
  trimByCurve(mesh: MeshHandle, options: TrimCurveOptions): TrimReport;
  trimByCurve(
    mesh: MeshHandle,
    curve: readonly (Readonly<Vec3> | SurfacePathPoint)[],
    options?: Omit<TrimCurveOptions, "points">,
  ): TrimReport;
  trimByCurve(
    mesh: MeshHandle,
    optionsOrCurve: TrimCurveOptions | readonly (Readonly<Vec3> | SurfacePathPoint)[],
    maybeOptions?: Omit<TrimCurveOptions, "points">,
  ): TrimReport {
    const { index, generation } = this.#id(mesh);
    const norm = normalizeTrimCurveArgs(optionsOrCurve, maybeOptions);
    const flatPoints = Float64Array.from(norm.points.flat());
    const r = call(() =>
      this.#scene().trim_by_curve(
        index,
        generation,
        flatPoints,
        norm.closed,
        norm.deleteInside,
        optional(norm.snapTolerance, "snapTolerance"),
      ),
    );
    return {
      kept: this.#meshHandle(r[0], r[1]),
      trianglesAdded: r[2],
      trianglesRemoved: r[3],
      imprintTriangles: r[4],
      cutTriangles: r[5],
      removedArea: r[6],
      verticesAdded: r[7],
      seamEdges: r[8],
    };
  }

  /**
   * Fills a single boundary loop with selectable continuity (`"flat"`, `"tangent"`, or `"curvature"`)
   * and nested island detection (one undo step).
   */
  fillHoleContinuity(
    mesh: MeshHandle,
    loopIndex: number,
    options: FillHolesContinuityOptions = {},
  ): FillContinuityStats {
    const { index, generation } = this.#id(mesh);
    const loopIdx = checkU32Int(loopIndex, "loopIndex");
    const norm = normalizeFillHolesContinuityOptions(options);
    const raw = call(() =>
      this.#scene().fill_hole_continuity(
        index,
        generation,
        loopIdx,
        FILL_CONTINUITY_CODES[norm.continuity],
        optional(norm.maxHolePerimeter, "maxHolePerimeter"),
        optional(norm.maxHoleVertices, "maxHoleVertices"),
        norm.refinePatch,
        optional(norm.smoothIterations, "smoothIterations"),
        norm.detectIslands,
      ),
    );
    return decodeFillContinuityStats(raw);
  }

  /**
   * Fills all eligible boundary loops with selectable continuity (one undo step).
   */
  fillAllHolesContinuity(
    mesh: MeshHandle,
    options: FillHolesContinuityOptions = {},
  ): FillContinuityStats {
    const { index, generation } = this.#id(mesh);
    const norm = normalizeFillHolesContinuityOptions(options);
    const raw = call(() =>
      this.#scene().fill_all_holes_continuity(
        index,
        generation,
        FILL_CONTINUITY_CODES[norm.continuity],
        optional(norm.maxHolePerimeter, "maxHolePerimeter"),
        optional(norm.maxHoleVertices, "maxHoleVertices"),
        norm.refinePatch,
        optional(norm.smoothIterations, "smoothIterations"),
        norm.detectIslands,
      ),
    );
    return decodeFillContinuityStats(raw);
  }

  /**
   * Bridges two boundary arcs (resolved from `loopA`/`loopB` vertex arrays when non-empty,
   * or via `options.loopAIndex`/`arcARange` and `loopBIndex`/`arcBRange`) in one undo step.
   */
  bridgePartialArcs(
    mesh: MeshHandle,
    loopA: Indices = [],
    loopB: Indices = [],
    options: PartialBridgeOptions = {},
  ): BridgeStats {
    const { index, generation } = this.#id(mesh);
    const vertsA = normalizeU32List(loopA, "loopA");
    const vertsB = normalizeU32List(loopB, "loopB");
    const norm = normalizePartialBridgeOptions(options);
    const raw = call(() =>
      this.#scene().bridge_partial_arcs(
        index,
        generation,
        Uint32Array.from(vertsA),
        Uint32Array.from(vertsB),
        norm.loopAIndex,
        norm.arcARange[0],
        norm.arcARange[1],
        norm.loopBIndex,
        norm.arcBRange[0],
        norm.arcBRange[1],
        norm.twistOffset,
        optional(norm.subdivisions, "subdivisions"),
      ),
    );
    return {
      trianglesAdded: raw[0],
      verticesAdded: raw[1],
      resultingLoops: raw[2],
      arcAVertices: raw[3],
      arcBVertices: raw[4],
    };
  }

  /**
   * Applies localized dynamic topology remeshing inside sphere `(center, radius)`,
   * locking any `pinned` vertex IDs (one undo step).
   */
  applyDyntopo(
    mesh: MeshHandle,
    center: Readonly<Vec3>,
    radius: number,
    options: DyntopoOptions = {},
    pinned: Indices = [],
  ): DyntopoReport {
    const { index, generation } = this.#id(mesh);
    const cr = normalizeDyntopoCenterRadius(center, radius);
    const norm = normalizeDyntopoOptions(options);
    const pinnedList = normalizeU32List(pinned, "pinned");
    const raw = call(() =>
      this.#scene().apply_dyntopo(
        index,
        generation,
        Float64Array.from(cr.center),
        cr.radius,
        DYNTOPO_MODE_CODES[norm.mode],
        optional(norm.detailSize, "detailSize"),
        optional(norm.minDetailRatio, "minDetailRatio"),
        optional(norm.maxDetailRatio, "maxDetailRatio"),
        norm.equalizeValence,
        norm.smoothTangent,
        Uint32Array.from(pinnedList),
      ),
    );
    return decodeDyntopoPatch(raw, 0);
  }

  /**
   * Applies localized dynamic topology remeshing followed by a brush dab (with optional
   * `protection`), coalescing cleanly inside an active `beginStep`/`endStep`.
   */
  dyntopoDab(
    mesh: MeshHandle,
    dab: SculptBrushOp,
    options: DyntopoOptions = {},
    protection?: VertexProtection,
  ): DyntopoDabReport {
    const { index, generation } = this.#id(mesh);
    if (!isBrushSculptOp(dab)) {
      throw invalid("dyntopoDab requires a brush sculpt operation");
    }
    const norm = normalizeDyntopoOptions(options);
    const effective = protection !== undefined ? ({ ...dab, protect: protection } as SculptBrushOp) : dab;
    const encoded = encodeRepair([effective]);
    const raw = call(() =>
      this.#scene().dyntopo_dab(
        index,
        generation,
        encoded.values,
        DYNTOPO_MODE_CODES[norm.mode],
        optional(norm.detailSize, "detailSize"),
        optional(norm.minDetailRatio, "minDetailRatio"),
        optional(norm.maxDetailRatio, "maxDetailRatio"),
        norm.equalizeValence,
        norm.smoothTangent,
      ),
    );
    return {
      moved: raw[0],
      maxDisplacement: raw[1],
      ...decodeDyntopoPatch(raw, 2),
    };
  }

  /**
   * Rigidly aligns the mesh `moving` to the mesh `fixed` by point-to-plane ICP,
   * with the closest points found through `fixed`'s BVH and trimmed by
   * `options.overlap`. A drag of either mesh ends first, recording its moves
   * as one step, once the arguments have been checked.
   *
   * **The initial guess is the current placements.** ICP finds the nearest
   * fit, so put the meshes roughly in place first with `setPlacement`.
   *
   * **Applying.** By default a good result becomes `moving`'s placement as one
   * undo step (`applied` in the result): converged, with `rmse` within `maxRmse`
   * and enough points in range. Otherwise nothing moves, and `notApplied` says
   * why; `placement` still holds the estimate, for `setPlacement` if it will do.
   * `apply: false` only returns it.
   *
   * **Undetermined poses.** A plane's slide and a sphere's or a cylinder's spin
   * are not fixed by the data, though facets or noise can let the iteration
   * settle with a tiny `rmse`. These report `"underconstrained"` and list the
   * motions in `undetermined`. So do coarse regular meshes with exact fits close
   * by: a 16-sided sphere fits every 22.5 degrees. The check is local, so a
   * cube's 90-degree symmetry does not count. It adds a bounded cost: up to 12
   * restarts of up to 12 steps on at most 10,000 points.
   *
   * **Scales.** Only rotation and translation are solved. `moving`'s scale is
   * applied to its points and kept. `fixed`'s scale, uniform or not, is
   * followed exactly on a copy baked through it, so each such call costs a BVH
   * build. All distances are in world units.
   *
   * @deprecated Use `scene.align.register()` instead.
   * @throws `UNKNOWN_MESH` for a removed handle; `INVALID_ARGUMENT` for one
   * mesh twice, a mesh without triangles or an invalid option; `STALE_BVH` for
   * a stale Manual `fixed`. Bad options and one mesh twice change nothing,
   * and a drag keeps running. The other errors come after a drag has ended, and
   * change nothing else.
   */
  register(moving: MeshHandle, fixed: MeshHandle, options: RegisterOptions = {}): RegisterResult {
    const m = this.#id(moving);
    const f = this.#id(fixed);
    checkRegisterOptions(moving === fixed, options);
    const maxIterations = optional(options.maxIterations, "maxIterations");
    const tolerance = optional(options.tolerance, "tolerance");
    const overlap = optional(options.overlap, "overlap");
    const maxDistance = optional(options.maxDistance, "maxDistance");
    const maxSamples = optional(options.maxSamples, "maxSamples");
    const maxRmse = optional(options.maxRmse, "maxRmse");
    const apply = options.apply ?? true;
    if (this.#drag?.mesh === moving || this.#drag?.mesh === fixed) {
      this.#drag.end();
    }
    const r = call(() =>
      this.#scene().register(
        m.index,
        m.generation,
        f.index,
        f.generation,
        maxIterations,
        tolerance,
        overlap,
        maxDistance,
        maxSamples,
        apply,
        maxRmse,
      ),
    );
    const status = REGISTER_STATUSES[r[17]];
    const undetermined: RegisterMotion[] = [];
    for (let at = 24; at < r.length; at += 10) {
      undetermined.push({
        translation: vec3At(r, at),
        rotation: vec3At(r, at + 3),
        about: vec3At(r, at + 6),
        alternativeRmse: r[at + 9],
      });
    }
    return {
      placement: {
        rotation: Array.from(r.subarray(0, 9)),
        translation: [r[9], r[10], r[11]],
        scale: [r[12], r[13], r[14]],
      },
      rmse: r[15],
      iterations: r[16],
      converged: status === "converged",
      status,
      applied: r[18] === 1,
      samples: r[19],
      inliers: r[20],
      conditioning: r[21],
      notApplied: REGISTER_NOT_APPLIED[r[22]],
      maxRmse: r[23],
      undetermined,
    };
  }

  /**
   * Aligns `moving` onto `fixed` from N corresponding world-space landmark pairs
   * using Umeyama SVD (one undo step).
   */
  alignByLandmarks(
    moving: MeshHandle,
    fixed: MeshHandle,
    pairs: readonly LandmarkPair[],
    allowScaling = false,
  ): LandmarkAlignment {
    const m = this.#id(moving);
    const f = this.#id(fixed);
    const norm = normalizeLandmarkPairs(moving === fixed, pairs, allowScaling);
    if (this.#drag?.mesh === moving || this.#drag?.mesh === fixed) {
      this.#drag.end();
    }
    const r = call(() =>
      this.#scene().align_by_landmarks(
        m.index,
        m.generation,
        f.index,
        f.generation,
        norm.sourcePoints,
        norm.targetPoints,
        norm.allowScaling,
      ),
    );
    return {
      placement: {
        rotation: Array.from(r.subarray(0, 9)),
        translation: vec3At(r, 9),
        scale: vec3At(r, 12),
      },
      scale: r[15],
      rmse: r[16],
    };
  }

  /**
   * Runs coarse pre-alignment (PCA centroid or OBB) followed by iterative ICP
   * with selectable error objective (`pointToPoint`, `pointToPlane`, or
   * `symmetricNormal`) and applies the placement to `moving` (one undo step).
   */
  registerMultistage(
    moving: MeshHandle,
    fixed: MeshHandle,
    options: RegistrationOptions = {},
  ): RegistrationReport {
    const m = this.#id(moving);
    const f = this.#id(fixed);
    const norm = normalizeRegistrationOptions(moving === fixed, options);
    if (this.#drag?.mesh === moving || this.#drag?.mesh === fixed) {
      this.#drag.end();
    }
    const r = call(() =>
      this.#scene().register_multistage(
        m.index,
        m.generation,
        f.index,
        f.generation,
        COARSE_ALIGN_CODES[norm.coarseMethod],
        ICP_OBJECTIVE_CODES[norm.objective],
        optional(norm.maxIterations, "maxIterations"),
        optional(norm.tolerance, "tolerance"),
        optional(norm.overlap, "overlap"),
        optional(norm.maxDistance, "maxDistance"),
        optional(norm.targetRmse, "targetRmse"),
        optional(norm.sampleCount, "sampleCount"),
        optional(norm.andersonWindow, "andersonWindow"),
      ),
    );
    return {
      placement: {
        rotation: Array.from(r.subarray(0, 9)),
        translation: vec3At(r, 9),
        scale: vec3At(r, 12),
      },
      transform: Array.from(r.subarray(15, 31)),
      finalRmse: r[31],
      iterations: r[32],
      status: REGISTER_STATUSES[r[33]],
      converged: r[34] === 1,
    };
  }

  /** Detects the dominant reflection symmetry plane of `mesh` in world space. */
  detectSymmetryPlane(mesh: MeshHandle): SymmetryPlaneReport {
    const { index, generation } = this.#id(mesh);
    const r = call(() => this.#scene().detect_symmetry_plane(index, generation));
    return {
      planeNormal: vec3At(r, 0),
      planePoint: vec3At(r, 3),
      symmetryErrorRms: r[6],
      symmetryScore: r[7],
    };
  }

  /**
   * Sets a mesh's placement: world = rotation · (scale · local) + translation,
   * where local is relative to the mesh origin. A quaternion is normalised
   * and converted in double precision. The scale defaults to `[1, 1, 1]`
   * (rigid) and must be 3 finite positive numbers.
   *
   * @throws `INVALID_ARGUMENT` when the rotation is not a proper rotation, the
   * scale is not 3 finite positive numbers, or a quaternion is zero.
   */
  setPlacement(mesh: MeshHandle, placement: PlacementInput): void {
    const { index, generation } = this.#id(mesh);
    const r = Float64Array.from(rotationMatrix(placement.rotation));
    const t = Float64Array.from(placement.translation);
    const s = placement.scale === undefined ? undefined : Float64Array.from(placement.scale);
    call(() => this.#scene().set_placement(index, generation, r, t, s));
  }

  /** A mesh's placement, with the rotation as a row-major matrix. */
  placement(mesh: MeshHandle): Placement {
    const { index, generation } = this.#id(mesh);
    const p = call(() => this.#peek().placement(index, generation));
    return {
      rotation: Array.from(p.subarray(0, 9)),
      translation: [p[9], p[10], p[11]],
      scale: [p[12], p[13], p[14]],
    };
  }

  /**
   * The mesh's origin. `views(mesh).positions()` are relative to it, while
   * `edit`'s `setPositions` and `addVertices` take positions with it added.
   */
  origin(mesh: MeshHandle): Vec3 {
    const { index, generation } = this.#id(mesh);
    const o = call(() => this.#peek().origin(index, generation));
    return [o[0], o[1], o[2]];
  }

  /**
   * The column-major world matrix of the local render coordinates,
   * `placement · translate(origin)`, ready for renderers (convert to `f32`
   * yourself). The rotation columns carry the scale; normals need the
   * inverse-transpose (three.js' normal matrix does this from the matrix).
   */
  matrix4(mesh: MeshHandle): Float64Array {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#peek().matrix4(index, generation));
  }

  /**
   * Starts (`points`) or ends (`null`) an interaction: a gesture that changes
   * a placement or a mesh many times a second (a drag, a brush stroke), during
   * which a distance field too large to recompute per update stays live near
   * the contact, and is made exact when the gesture ends.
   *
   * While it lasts, a field with more finite values than `points` updates
   * only the vertices near its moved targets (within a margin that follows
   * the work, about `points` vertices an update), the vertices an edit moved
   * and a sweep of a quarter of `points` others. The rest keep their values
   * and colours, out of date by at most how far the meshes moved since, so
   * nothing turns far meanwhile. A smaller field updates as usual. Ending it
   * recomputes the fields it left out of date: their values and colours are
   * then those of an exact update. A gesture that changed nothing costs
   * nothing. The results do not depend on the thread count.
   *
   * @throws `INVALID_ARGUMENT` unless `points` is `null` or an integer in
   * `[1, 2^32)`.
   */
  setFieldInteraction(points: number | null): void {
    const budget = checkInteractionPoints(points);
    call(() => this.#scene().set_field_interaction(budget ?? undefined));
  }

  /** Sets when the mesh's derived data follows its edits; see {@link UpdateMode}. */
  setMode(mesh: MeshHandle, mode: UpdateMode): void {
    const { index, generation } = this.#id(mesh);
    const m = modeCode(mode);
    call(() => this.#scene().set_mode(index, generation, m));
  }

  /** When the mesh's derived data follows its edits; see {@link UpdateMode}. */
  mode(mesh: MeshHandle): UpdateMode {
    const { index, generation } = this.#id(mesh);
    const code = call(() => this.#peek().mode(index, generation));
    return MODE_NAMES[code] ?? "eager";
  }

  /**
   * The box around the vertices the live triangles use, in the mesh's local
   * render coordinates ({@link Scene.matrix4} maps them to the world). Dead
   * slots keep stale positions, so they are excluded. `null` without live
   * triangles.
   */
  bounds(mesh: MeshHandle): Bounds | null {
    const { index, generation } = this.#id(mesh);
    const b = call(() => this.#peek().bounds(index, generation));
    if (b.length === 0) {
      return null;
    }
    const min: Vec3 = [b[0], b[1], b[2]];
    const max: Vec3 = [b[3], b[4], b[5]];
    return {
      min,
      max,
      center: [(min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2],
      size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]],
    };
  }

  /** Brings the mesh's derived data up to date now, whatever its mode. */
  update(mesh: MeshHandle): void {
    const { index, generation } = this.#id(mesh);
    call(() => this.#scene().update(index, generation));
  }

  /** Brings every mesh that is not `"manual"` up to date. */
  flush(): void {
    const s = this.#scene();
    call(() => s.flush());
  }

  /** Vertex slots, alive or dead: the vertex length of the render buffers. */
  vertexSlots(mesh: MeshHandle): number {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#peek().vertex_slots(index, generation));
  }

  /** Triangle slots, alive or dead: the triangle length of the index buffer. */
  triangleSlots(mesh: MeshHandle): number {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#peek().triangle_slots(index, generation));
  }

  /** Alive vertices. */
  vertexCount(mesh: MeshHandle): number {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#peek().vertex_count(index, generation));
  }

  /** Alive triangles. */
  triangleCount(mesh: MeshHandle): number {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#peek().triangle_count(index, generation));
  }

  /**
   * Zero-copy views of the mesh's render buffers. Each getter builds a fresh
   * view; re-acquire views after every scene call that may allocate, since a
   * kept one may read other data or be empty (see {@link MeshViews}).
   */
  views(mesh: MeshHandle): SceneMeshViews {
    const { index, generation } = this.#id(mesh);
    // Fail now, not on the first getter, for a removed mesh.
    call(() => this.#peek().vertex_slots(index, generation));
    return meshViews(() => this.#peek(), index, generation, this.#guard);
  }

  // ---- Changes ----

  /**
   * Everything that changed since the previous call, one record per mesh.
   * There is a single consumer: apps that use {@link Scene.onChanges} call
   * {@link Scene.commitFrame} instead.
   */
  takeChanges(): MeshChange[] {
    // A coalesced drag's latest pose lands first, so the frame reports it.
    this.#drag?.applyPending();
    const s = this.#scene();
    // Before the handles of meshes that are gone are dropped.
    this.#settleHistory();
    const raw = decodeChanges(call(() => s.take_changes()));
    const out = raw.map(
      (c): MeshChange => ({
        mesh: this.#meshHandle(c.index, c.generation),
        added: c.added,
        removed: c.removed,
        ...(c.restorable ? { restorable: true as const } : {}),
        placementChanged: c.placementChanged,
        capacityChanged: c.capacityChanged,
        positions: c.positions,
        normals: c.normals,
        colors: c.colors,
        indices: c.indices,
        ...(c.uvs === undefined ? {} : { uvs: c.uvs }),
        fieldsChanged: c.fields.map((f) =>
          this.#rawHandle(this.#fields, () => new FieldHandle(), f),
        ),
        sectionsChanged: c.sections.map((x) =>
          this.#rawHandle(this.#sections, () => new SectionHandle(), x),
        ),
      }),
    );
    // The id of a mesh removed for good never matches again: drop its
    // handle, whatever removed it. Every removal is in this message (or was
    // never reported, for a mesh added and removed in between), so removed
    // handles can go. A restorable one is kept for the way back, until the
    // history drops it.
    for (const c of raw) {
      if (c.removed && !c.restorable) {
        this.#meshes.delete(`${c.index}:${c.generation}`);
      }
    }
    this.#removed.clear();
    if (this.#prune) {
      this.#prune = false;
      for (const [key, handle] of this.#meshes) {
        const { index, generation } = meshIds.get(handle) as HandleId;
        if (!s.has_mesh(index, generation) && !s.is_restorable(index, generation)) {
          this.#meshes.delete(key);
        }
      }
    }
    return out;
  }

  /**
   * Registers a listener for {@link Scene.commitFrame}. Returns a function
   * that unregisters it.
   */
  onChanges(listener: (changes: MeshChange[]) => void): () => void {
    this.#scene();
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /**
   * Takes the changes once and delivers the same array to every listener,
   * then returns it. Call it once per animation frame. Every listener runs
   * even if one throws; the first error is rethrown afterwards.
   */
  commitFrame(): MeshChange[] {
    const changes = this.takeChanges();
    let failure: { error: unknown } | undefined;
    for (const listener of [...this.#listeners]) {
      try {
        listener(changes);
      } catch (error) {
        failure ??= { error };
      }
    }
    if (failure !== undefined) {
      throw failure.error;
    }
    return changes;
  }

  // ---- History ----

  /**
   * Undoes the latest step; an active drag is ended first. Without an open
   * step around the drag, the drag is what gets undone; inside a caller's
   * open step, that whole step (drag included) is closed and undone. A mesh
   * the step added undoably leaves the scene, and one it removed undoably
   * comes back (see {@link MeshChange.added}). Returns `false` when there is
   * nothing to undo.
   */
  undo(): boolean {
    const s = this.#scene();
    this.#drag?.end();
    this.#prune = true;
    const done = call(() => s.undo());
    this.#stepDepth = 0;
    this.#settleHistory();
    return done;
  }

  /** Redoes the latest undone step. Returns `false` when there is nothing to redo. */
  redo(): boolean {
    const s = this.#scene();
    this.#drag?.end();
    this.#prune = true;
    const done = call(() => s.redo());
    this.#stepDepth = 0;
    this.#settleHistory();
    return done;
  }

  /** True if {@link Scene.undo} would undo something. */
  canUndo(): boolean {
    const s = this.#peek();
    return call(() => s.can_undo());
  }

  /** True if {@link Scene.redo} would redo something. */
  canRedo(): boolean {
    const s = this.#peek();
    return call(() => s.can_redo());
  }

  /** Number of steps available to undo. */
  undoCount(): number {
    const s = this.#peek();
    return call(() => s.undo_count());
  }

  /** Number of steps available to redo. */
  redoCount(): number {
    const s = this.#peek();
    return call(() => s.redo_count());
  }

  /** Closes an open step, then drops every undo and redo step. */
  clearHistory(): void {
    const s = this.#scene();
    this.#drag?.end();
    this.#prune = true;
    call(() => s.clear_history());
    this.#stepDepth = 0;
    this.#settleHistory();
  }

  /**
   * Records an entry of the application's own in the history, in the open
   * step or as a step of its own, for state that is not the scene's: a
   * selection, a list of curves, a document's title. Make the change, then
   * record how to take it back and make it again. The entry is undone, redone
   * and cancelled in order with mesh edits and with its step, counts against
   * the budget, and drops the steps undone before it.
   *
   * On undo its `undo` is called before {@link Scene.undo} returns, once
   * every mesh of the step has changed; the entries of one step are called in
   * reverse order, and in order on redo. A callback should not change the
   * scene (that would be a new step); an error it throws is reported
   * (`reportError`), and the undo stands.
   *
   * @throws `INVALID_ARGUMENT` for an entry without `undo` and `redo`, or with
   * bytes below 0. Nothing is recorded then, and no function is called.
   *
   * @example
   * ```ts
   * const before = doc.title;
   * const after = input.value;
   * doc.title = after;
   * scene.recordEntry({
   *   undo: () => (doc.title = before),
   *   redo: () => (doc.title = after),
   *   bytes: 2 * (before.length + after.length),
   * });
   * ```
   */
  recordEntry(entry: HistoryEntry): void {
    const { bytes, coalesce } = checkHistoryEntry(entry);
    const s = this.#scene();
    if (coalesce !== undefined && (this.#coalesce.id === 0 || coalesce !== this.#coalesce.key)) {
      // Entries merge only with the one right before them, so a number is
      // enough for each run of equal keys.
      this.#coalesce = { key: coalesce, id: this.#coalesce.id + 1 };
    }
    const id = this.#entries.add(entry);
    try {
      call(() => s.record_entry(id, bytes, coalesce === undefined ? 0 : this.#coalesce.id));
    } catch (e) {
      this.#entries.forget(id);
      throw e;
    }
    this.#settleHistory();
  }

  /** The most bytes the history may hold; see {@link SceneOptions.historyBudget}. */
  historyBudget(): number {
    return call(() => this.#peek().history_budget());
  }

  /**
   * Changes the most bytes the history may hold
   * ({@link SceneOptions.historyBudget}). A smaller budget is met at once:
   * the oldest steps go first, then the undone steps furthest from being
   * redone. The meshes in the scene stay as they are, and an open step is
   * kept until it closes.
   *
   * @throws `INVALID_ARGUMENT` for anything but a number, 0 or more.
   */
  setHistoryBudget(bytes: number): void {
    const budget = checkHistoryBudget(bytes);
    const s = this.#scene();
    this.#prune = true;
    call(() => s.set_history_budget(budget));
    this.#settleHistory();
  }

  /** The bytes the history holds now, the open step included. */
  historyBytes(): number {
    return call(() => this.#peek().history_bytes());
  }

  /**
   * Registers a listener called with each step the history could not keep,
   * since it is larger than the whole budget: an action that is permanent, or
   * one just undone that cannot be redone. Steps dropped later, to make room
   * for newer ones or by {@link Scene.setHistoryBudget}, are not reported.
   * It is called by the history calls themselves (`removeMesh`, `join`,
   * `endStep`, `undo`, ...), and within a microtask of any other. Returns a
   * function that unregisters it.
   *
   * @example
   * ```ts
   * scene.onPermanent(({ lost, gone }) => {
   *   if (lost === "undo") {
   *     notify(gone.length > 0 ? "The removal cannot be undone." : "The change cannot be undone.");
   *   }
   * });
   * ```
   */
  onPermanent(listener: PermanentListener): () => void {
    this.#scene();
    if (this.#permanentListeners.size === 0) {
      // What was reported to no one.
      call(() => this.#peek().take_permanent());
    }
    this.#permanentListeners.add(listener);
    return () => {
      this.#permanentListeners.delete(listener);
    };
  }

  /**
   * Opens a history step, or one more nesting level of the open one. Edits,
   * placement changes and undoable adds and removals until the matching
   * {@link Scene.endStep} are undone together.
   */
  beginStep(): void {
    const s = this.#scene();
    call(() => s.begin_step());
    this.#stepDepth++;
  }

  /**
   * Ends one nesting level of the open step. Returns `true` iff an outermost
   * non-empty step was committed onto the undo stack; returns `false` while
   * nested or if an empty step was dropped. Throws `STEP_NOT_OPEN` when none is open.
   */
  endStep(): boolean {
    const s = this.#scene();
    const drag = this.#drag;
    if (drag !== undefined && this.#stepDepth > 0 && this.#stepDepth <= drag.depth) {
      // The caller is closing the drag's step with a coalesced pose still
      // pending: land it in the closing step, as a non-coalesced move would.
      drag.applyPending();
    }
    const committed = call(() => s.end_step());
    this.#stepDepth--;
    // The caller closed the drag's step themselves.
    if (this.#drag !== undefined && this.#stepDepth < this.#drag.depth) {
      this.#drag.abandon();
    }
    this.#settleHistory();
    return committed;
  }

  /**
   * Reverts and discards the open step, however deeply nested. The
   * application's entries in it are undone and dropped. Throws `STEP_NOT_OPEN`
   * when none is open.
   */
  cancelStep(): void {
    const s = this.#scene();
    this.#prune = true;
    call(() => s.cancel_step());
    this.#stepDepth = 0;
    // The drag's step is gone with it: later moves must not record steps.
    this.#drag?.abandon();
    this.#settleHistory();
  }

  /**
   * Starts dragging a mesh: the moves until {@link DragSession.end} form one
   * undo step (nested in the open step, if there is one). One drag at a time.
   * Every {@link DragSession.move} recomputes the eager fields, so make at most
   * one move per animation frame, with the latest pointer pose, or pass
   * `{ coalesce: true }` to have the drag do that for you.
   */
  drag(mesh: MeshHandle, options: DragOptions = {}): DragSession {
    this.#id(mesh);
    if (this.#drag !== undefined) {
      throw invalid("a drag is already active; end or cancel it first");
    }
    const coalesce = options.coalesce ?? false;
    const start = this.placement(mesh);
    const collisionActive = this.hasActiveCollisionResponse(mesh);
    const outermost = this.#stepDepth === 0;
    this.beginStep();
    const depth = this.#stepDepth;
    let active = true;
    let moved = false;
    /** The latest coalesced pose, not yet applied. */
    let pending: PlacementInput | undefined;
    const finish = (): boolean => {
      if (!active) {
        return false;
      }
      active = false;
      this.#drag = undefined;
      return true;
    };
    // Closes the drag's level and any opened inside it.
    const close = () => {
      while (this.#stepDepth >= depth) {
        this.endStep();
      }
    };
    const applyPose = (pose: PlacementInput) => {
      if (!collisionActive) {
        this.setPlacement(mesh, pose);
        return;
      }
      moved = true;
      this.moveWithCollision(mesh, pose, false);
    };
    const applyPending = () => {
      if (pending !== undefined) {
        const pose = pending;
        pending = undefined;
        applyPose(pose);
      }
    };
    const session: DragSession & ActiveDrag = {
      depth,
      mesh,
      get active() {
        return active;
      },
      move: (placement) => {
        if (!active) {
          throw invalid("the drag is over");
        }
        if (!coalesce) {
          applyPose(placement);
          return;
        }
        // Validate the shape and the values now, so a bad pose throws here
        // and not at the frame. Whether a matrix is a proper rotation (and
        // the scale positive) is still checked when the pose is applied.
        const rotation = rotationMatrix(placement.rotation);
        if (!rotation.every(Number.isFinite)) {
          throw invalid("rotation must be finite numbers");
        }
        const t = placement.translation;
        if (t?.length !== 3 || ![t[0], t[1], t[2]].every(Number.isFinite)) {
          throw invalid("translation must be 3 finite numbers");
        }
        const s = placement.scale;
        if (s !== undefined && (s.length !== 3 || ![s[0], s[1], s[2]].every(Number.isFinite))) {
          throw invalid("scale must be 3 finite numbers");
        }
        pending = {
          rotation,
          translation: [t[0], t[1], t[2]],
          ...(s === undefined ? {} : { scale: [s[0], s[1], s[2]] as Vec3 }),
        };
      },
      end: () => {
        if (finish()) {
          try {
            applyPending();
            if (collisionActive && moved) {
              this.commitCollisionInteraction(mesh);
            }
          } finally {
            close();
          }
        }
      },
      cancel: () => {
        if (!finish()) {
          return;
        }
        pending = undefined;
        if (outermost) {
          // The drag's step is the whole step: reverting it puts the
          // placement back and leaves no entry (a restore-then-end would
          // leave a no-op one).
          this.cancelStep();
          return;
        }
        // Inside the caller's step: restore, keeping their step open.
        try {
          this.setPlacement(mesh, start);
        } finally {
          close();
        }
      },
      abandon: () => {
        finish();
      },
      applyPending,
    };
    this.#drag = session;
    return session;
  }

  // ---- Geometry edits and repair ----

  /**
   * Edits a mesh's geometry with a list of ops, run in Rust as one
   * transaction: one undo step (or part of the open step), and when any op
   * fails nothing changes and nothing is recorded. Positions are world
   * coordinates, mapped to local with the mesh's placement and origin. Ids
   * may be {@link EditRef}s to ids added by earlier ops of the list; every
   * ref is checked before anything is written. Normals, colours, fields,
   * sections and the BVH follow by the mesh's mode.
   *
   * @throws `INVALID_INDEX` for a bad ref or an id that is not alive;
   * `INVALID_ARGUMENT` for a malformed op, positions not 3 per vertex or not
   * finite in local `f32`, or removing a vertex still in use.
   */
  edit(mesh: MeshHandle, ops: readonly EditOp[]): EditResult {
    const { index, generation } = this.#id(mesh);
    const { words, values } = encodeEdit(ops);
    const out = call(() => this.#scene().edit(index, generation, words, values));
    const added: Uint32Array[] = [];
    let at = 0;
    while (at < out.length) {
      const n = out[at];
      added.push(out.slice(at + 1, at + 1 + n));
      at += 1 + n;
    }
    return { added };
  }

  /**
   * Removes the mesh's dead slots and renumbers the rest. Its next change
   * record has every buffer `"all"` and `capacityChanged` when the slot counts
   * shrank. The mesh's earlier edits leave the history (its placement changes
   * stay undoable).
   */
  compact(mesh: MeshHandle): void {
    const { index, generation } = this.#id(mesh);
    call(() => this.#scene().compact(index, generation));
  }

  /**
   * A read-only report of the mesh's defects: boundary loops (whose ids
   * `fillHoles` takes), coincident vertices, degenerate and duplicate
   * triangles, non-manifold edges and vertices, components, orientation
   * conflicts and, on request, self-intersection.
   *
   * @deprecated Use `scene.inspect.analyze()` or `scene.repair.analyze()` instead.
   * @throws `INVALID_ARGUMENT` for a negative or non-finite `weldTolerance`; `STALE_BVH`, see {@link AnalyzeOptions.selfIntersection}.
   */
  analyze(mesh: MeshHandle, options: AnalyzeOptions = {}): Analysis {
    const { index, generation } = this.#id(mesh);
    const maxListed = options.maxListed ?? 1000;
    if (!Number.isInteger(maxListed) || maxListed < 0 || maxListed >= U32_LIMIT) {
      throw invalid("maxListed must be a non-negative integer");
    }
    const tolerance = options.weldTolerance ?? 0;
    const si = options.selfIntersection ?? false;
    const r = call(() => this.#scene().analyze(index, generation, tolerance, si, maxListed));
    return decodeAnalysis(new Reader(r));
  }

  /**
   * Scalar measurements of a mesh in world coordinates: its surface area
   * (always) and, when watertight, its enclosed volume. An open or
   * non-manifold mesh still gets its area; only `volume` is `null`, with
   * `volumeReason` saying why. A read-only call: it leaves every view
   * valid.
   *
   * @deprecated Use `scene.inspect.measure()` instead.
   */
  measure(mesh: MeshHandle): MeasureResult {
    const { index, generation } = this.#id(mesh);
    const r = call(() => this.#peek().measure(index, generation));
    const closed = r[2] === 1;
    return {
      area: r[0],
      volume: Number.isNaN(r[1]) ? null : r[1],
      closed,
      volumeReason: closed ? null : r[3] === 2 ? "non-manifold" : "open",
      boundaryLoops: r[4],
      nonManifoldEdges: r[5],
      orientationConflicts: r[6],
    };
  }

  /**
   * Runs one repair operation and returns its report, or a list of them in
   * order and returns their reports. A list is one transaction: one undo step,
   * and when any operation fails nothing changes and nothing is recorded.
   * `{ kind: "auto" }` runs the standard cleanup pipeline the same way and
   * returns a report per stage; see {@link AutoRepairRequest}.
   */
  #runRepair(
    mesh: MeshHandle,
    op: RepairOp | readonly RepairOp[] | AutoRepairRequest,
  ): RepairReport | RepairReport[] | AutoRepairReport {
    const { index, generation } = this.#id(mesh);
    if (isAutoRepair(op)) {
      const noLoops = new Uint32Array();
      if (
        op.preset === undefined &&
        op.selfIntersectionMode === undefined &&
        op.voxelSize === undefined &&
        op.maxVoxels === undefined
      ) {
        const values = Float64Array.of(
          AUTO_REPAIR_CODE,
          optional(op.weldTolerance, "weldTolerance"),
          optional(op.minTriangles, "minTriangles"),
          optional(op.maxEdges, "maxEdges"),
          op.fair === undefined ? Number.NaN : flagOf(op.fair, true),
        );
        return decodeAutoReport(new Reader(call(() => this.#scene().repair(index, generation, values, noLoops))));
      }
      const preset = op.preset === undefined ? Number.NaN : codeIn(PRESET_CODES, op.preset, "preset");
      const siMode =
        op.selfIntersectionMode === undefined
          ? Number.NaN
          : codeIn(SELF_INTERSECTION_MODE_CODES, op.selfIntersectionMode, "selfIntersectionMode");
      const values = Float64Array.of(
        AUTO_REPAIR_PRESET_CODE,
        preset,
        siMode,
        optional(op.weldTolerance, "weldTolerance"),
        optional(op.minTriangles, "minTriangles"),
        optional(op.maxEdges, "maxEdges"),
        op.fair === undefined ? Number.NaN : flagOf(op.fair, true),
        optVoxelSize(op.voxelSize),
        optMaxVoxels(op.maxVoxels),
      );
      return decodeAutoReport(new Reader(call(() => this.#scene().repair(index, generation, values, noLoops))));
    }
    const ops: readonly RepairOp[] = Array.isArray(op) ? op : [op as RepairOp];
    const { values, loops } = encodeRepair(ops);
    const r = new Reader(call(() => this.#scene().repair(index, generation, values, loops)));
    const reports = ops.map((o) => decodeReport(o.op, r));
    return Array.isArray(op) ? reports : reports[0];
  }

  /**
   * Live triangle-used vertex ids of `mesh` inside the closed local-space
   * sphere `(center, radius)`, in ascending order. Brings a `"lazy"` BVH up
   * to date first; throws `STALE_BVH` on a stale `"manual"` mesh.
   *
   * @deprecated Use `scene.sculpt.verticesInSphere()` instead.
   * @throws `UNKNOWN_MESH` for a removed handle; `INVALID_ARGUMENT` when
   * `center` is not 3 finite numbers or `radius` is negative or non-finite;
   * `STALE_BVH` for a stale `"manual"` mesh.
   */
  verticesInSphere(mesh: MeshHandle, center: Readonly<Vec3>, radius: number): Uint32Array {
    const { index, generation } = this.#id(mesh);
    const c = center as readonly number[] | undefined;
    if (c?.length !== 3 || ![c[0], c[1], c[2]].every((x) => typeof x === "number" && Number.isFinite(x))) {
      throw invalid("center must be 3 finite numbers");
    }
    if (typeof radius !== "number" || !Number.isFinite(radius) || radius < 0) {
      throw invalid("radius must be a finite non-negative number");
    }
    return call(() => this.#scene().vertices_in_sphere(index, generation, c[0], c[1], c[2], radius));
  }

  // ---- Queries (world space) ----

  /**
   * The nearest hit of a world ray over every mesh, or over
   * {@link RaycastOptions.meshes}, or `null`. `direction` need not be unit
   * length; `distance` is in world units. The Lazy ones among those meshes
   * are brought up to date first.
   *
   * @deprecated Use `scene.inspect.raycast()` instead.
   * @throws `INVALID_ARGUMENT` for a non-finite origin or a zero direction;
   *   `UNKNOWN_MESH` for a removed mesh in `meshes`; `STALE_BVH` for a stale
   *   `"manual"` mesh among those it looks at.
   */
  raycast(origin: Readonly<Vec3>, direction: Readonly<Vec3>, options: RaycastOptions = {}): RayHit | null {
    const s = this.#scene();
    const o = Float64Array.from(origin);
    const d = Float64Array.from(direction);
    const cull = codeIn(CULLS, options.cull ?? "none", "cull");
    const min = options.minDistance ?? 0;
    const max = options.maxDistance ?? Number.POSITIVE_INFINITY;
    const only = options.meshes === undefined ? null : this.#flatIds(options.meshes);
    const h = call(() =>
      only === null ? s.raycast(o, d, min, max, cull) : s.raycast_on(only, o, d, min, max, cull),
    );
    if (h.length === 0) {
      return null;
    }
    return {
      mesh: this.#meshHandle(h[0], h[1]),
      triangle: h[2],
      point: vec3At(h, 3),
      distance: h[6],
      barycentric: vec3At(h, 7),
    };
  }

  /**
   * The surface point nearest to a world point, over every mesh or one, or
   * `null` when none is within `maxDistance`.
   *
   * @deprecated Use `scene.inspect.closestPoint()` instead.
   */
  closestPoint(point: Readonly<Vec3>, options: ClosestPointOptions = {}): ClosestHit | null {
    const s = this.#scene();
    const p = Float64Array.from(point);
    const max = options.maxDistance ?? Number.POSITIVE_INFINITY;
    let h: Float64Array;
    if (options.mesh === undefined) {
      h = call(() => s.closest_point(p, max));
    } else {
      const { index, generation } = this.#id(options.mesh);
      h = call(() => s.closest_point_on(index, generation, p, max));
    }
    if (h.length === 0) {
      return null;
    }
    return {
      mesh: this.#meshHandle(h[0], h[1]),
      triangle: h[2],
      point: vec3At(h, 3),
      distance: h[6],
    };
  }

  /**
   * The distance between two meshes' surfaces as placed, with a closest pair
   * of points, or `null` when it exceeds `maxDistance` (default `Infinity`)
   * or a mesh has no triangle.
   *
   * @deprecated Use `scene.inspect.meshDistance()` instead.
   */
  meshDistance(a: MeshHandle, b: MeshHandle, options: { maxDistance?: number } = {}): MeshDistance | null {
    const ia = this.#id(a);
    const ib = this.#id(b);
    const max = options.maxDistance ?? Number.POSITIVE_INFINITY;
    const d = call(() =>
      this.#scene().mesh_distance(ia.index, ia.generation, ib.index, ib.generation, max),
    );
    if (d.length === 0) {
      return null;
    }
    return { distance: d[0], a: vec3At(d, 1), b: vec3At(d, 4), triangleA: d[7], triangleB: d[8] };
  }

  /**
   * Whether two meshes intersect or touch as placed.
   *
   * @deprecated Use `scene.inspect.intersects()` instead.
   */
  intersects(a: MeshHandle, b: MeshHandle): boolean {
    const ia = this.#id(a);
    const ib = this.#id(b);
    return call(() => this.#scene().intersects(ia.index, ia.generation, ib.index, ib.generation));
  }

  /**
   * The live triangle slots of `mesh` that intersect or touch another of its
   * own triangles, ascending, each once. Triangles that share a vertex are
   * never tested against each other (neighbours always touch), and
   * degenerate triangles are skipped, as for
   * {@link AnalyzeOptions.selfIntersection}. The placement does not change
   * the answer. The mesh's BVH is brought up to date first.
   *
   * @throws `STALE_BVH` for a `"manual"` mesh whose BVH is stale.
   */
  selfIntersectingTriangles(mesh: MeshHandle): Uint32Array {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#scene().self_intersecting_triangles(index, generation));
  }

  /**
   * Every mesh pair (or every pair of `pairs`) within `margin`, sorted by mesh id.
   *
   * @deprecated Use `scene.inspect.findContacts()` instead.
   */
  findContacts(options: FindContactsOptions = {}): Contact[] {
    const s = this.#scene();
    const pairs = options.pairs === undefined ? undefined : this.#flatIds(options.pairs.flat());
    const msg = call(() => s.find_contacts(options.margin ?? 0, pairs));
    const out: Contact[] = [];
    let at = 1;
    for (let k = 0; k < msg[0]; k++) {
      const na = msg[at + 6];
      const nb = msg[at + 7];
      const start = at + 8;
      out.push({
        a: this.#meshHandle(msg[at], msg[at + 1]),
        b: this.#meshHandle(msg[at + 2], msg[at + 3]),
        intersecting: msg[at + 4] === 1,
        distance: msg[at + 5],
        trianglesA: Uint32Array.from(msg.subarray(start, start + na)),
        trianglesB: Uint32Array.from(msg.subarray(start + na, start + na + nb)),
      });
      at = start + na + nb;
    }
    return out;
  }

  /** Evaluates printability overhang angles and support surface area in world coordinates. */
  overhangs(mesh: MeshHandle, options: OverhangOptions = {}): OverhangReport {
    const { index, generation } = this.#id(mesh);
    const norm = normalizeOverhangOptions(options);
    const r = call(() =>
      this.#scene().overhangs(
        index,
        generation,
        Float64Array.from(norm.buildDirection),
        optional(norm.criticalAngleDeg, "criticalAngleDeg"),
      ),
    );
    return {
      totalSupportArea: r[0],
      overhangFaceCount: r[1],
      maxOverhangAngleDeg: r[2],
      vertexAnglesDeg: Float32Array.from(r.subarray(3)),
    };
  }

  /** Evaluates triangle element quality metrics across `mesh` in world coordinates. */
  triangleQuality(
    mesh: MeshHandle,
    metricOrOptions: QualityMetric | TriangleQualityOptions = "radiusRatio",
    sliverThreshold?: number,
  ): QualityReport {
    const { index, generation } = this.#id(mesh);
    const norm = normalizeQualityArgs(metricOrOptions, sliverThreshold);
    const r = call(() =>
      this.#scene().triangle_quality(index, generation, QUALITY_METRIC_CODES[norm.metric], norm.sliverThreshold),
    );
    return {
      min: r[0],
      max: r[1],
      mean: r[2],
      sliverTriangleCount: r[3],
      liveTriangleCount: r[4],
      vertexQuality: Float32Array.from(r.subarray(5)),
    };
  }

  /** Computes vertex-to-surface Hausdorff / signed deviation from `source` to `target` in world units. */
  meshDeviation(source: MeshHandle, target: MeshHandle, options: DeviationOptions = {}): DeviationStats {
    const src = this.#id(source);
    const tgt = this.#id(target);
    const norm = normalizeDeviationOptions(options);
    const r = call(() =>
      this.#scene().mesh_deviation(
        src.index,
        src.generation,
        tgt.index,
        tgt.generation,
        norm.signed,
        optional(norm.maxDistance, "maxDistance"),
      ),
    );
    return {
      min: r[0],
      max: r[1],
      mean: r[2],
      rms: r[3],
      p95: r[4],
      sampleCount: r[5],
      vertexDeviations: Float32Array.from(r.subarray(6)),
    };
  }

  /**
   * Computes per-vertex surface geodesic distances from `sources` in world
   * units; `inspect.geodesicDistances` says what `"heatMethod"` keeps.
   */
  geodesicDistances(
    mesh: MeshHandle,
    sources: number | readonly number[],
    options: GeodesicOptions = {},
  ): Float32Array {
    const { index, generation } = this.#id(mesh);
    const src = normalizeSourceVertices(sources);
    const norm = normalizeGeodesicOptions(options);
    throwIfAborted(options.signal);
    return call(() =>
      this.#scene().geodesic_distances(
        index,
        generation,
        src,
        GEODESIC_METHOD_CODES[norm.method],
        optional(norm.maxDistance, "maxDistance"),
        optional(norm.timeStepScale, "timeStepScale"),
      ),
    );
  }

  /** Frees what `"heatMethod"` queries keep for the next one of the same mesh. */
  releaseGeodesics(): void {
    call(() => this.#peek().release_geodesics());
  }

  /** Traces the intrinsic shortest surface path from `sources` to `targetVertex` in world coordinates. */
  shortestSurfacePath(
    mesh: MeshHandle,
    sources: number | readonly number[],
    targetVertex: number,
    options: SurfacePathOptions = {},
  ): SurfacePathPoint[] {
    const { index, generation } = this.#id(mesh);
    const src = normalizeSourceVertices(sources);
    const target = normalizeSurfacePathTarget(targetVertex);
    const { distances, geodesic } = checkSurfacePathOptions(options);
    throwIfAborted(options.signal);
    const dists =
      distances ??
      call(() =>
        this.#scene().geodesic_distances(
          index,
          generation,
          src,
          GEODESIC_METHOD_CODES[geodesic.method],
          optional(geodesic.maxDistance, "maxDistance"),
          optional(geodesic.timeStepScale, "timeStepScale"),
        ),
      );
    const r = call(() => this.#scene().shortest_surface_path(index, generation, dists, src, target));
    const points: SurfacePathPoint[] = [];
    for (let at = 0; at < r.length; at += 7) {
      points.push({
        position: vec3At(r, at),
        triangle: r[at + 3],
        barycentric: vec3At(r, at + 4),
      });
    }
    return points;
  }

  // ---- Selections ----

  /**
   * Selects vertices of a mesh: a sphere brush, a lasso polygon, or the
   * connected component holding a seed vertex. The result is a snapshot
   * (ascending ids plus the mesh's content stamp); any edit, repair, compact,
   * undo or redo of the mesh invalidates it, and the selection methods then
   * throw `STALE_SELECTION` instead of silently remapping ids. Placement
   * changes keep selections valid. Only vertices a live triangle uses can
   * be selected (dead or never-used slots never are).
   *
   * @throws `UNKNOWN_MESH` for a removed mesh; `INVALID_ARGUMENT` for a bad
   * spec; `INVALID_INDEX` for an out-of-range component seed.
   */
  select(mesh: MeshHandle, spec: SelectSpec): VertexSelection {
    checkSpec(spec);
    this.#id(mesh);
    const views = this.views(mesh);
    const slots = this.vertexSlots(mesh);
    const positions = views.positions().slice();
    const indices = views.indices().slice();
    const topology = buildTopology(indices, slots);
    let ids: number[];
    switch (spec.kind) {
      case "brush": {
        let center = spec.center;
        let radius = spec.radius;
        let stretch: Float64Array | undefined;
        if (spec.space === "world") {
          const matrix = this.matrix4(mesh);
          center = transformPoint(invertMatrix4(matrix), spec.center);
          const { scale } = this.placement(mesh);
          if (scale === undefined || (scale[0] === scale[1] && scale[1] === scale[2])) {
            radius = spec.radius / meanStretch(matrix);
          } else {
            // The world's ball is none in the mesh: distances are the world's.
            stretch = matrix;
          }
        }
        ids = brushPick(positions, topology.used, center, radius, stretch);
        break;
      }
      case "lasso":
        ids = lassoPick(positions, topology.used, spec.polygon, spec.axis ?? "xy");
        break;
      case "component":
        ids = componentOf(topology, spec.seed);
        break;
    }
    return { mesh, vertices: Uint32Array.from(ids), stamp: meshAdds(this).stamp(mesh) };
  }

  /**
   * Whether `sel` is still usable: its mesh is alive and no topology edit
   * landed since it was taken. Never throws.
   */
  selectionAlive(sel: VertexSelection): boolean {
    try {
      if (sel === null || typeof sel !== "object" || !(sel.vertices instanceof Uint32Array)) {
        return false;
      }
      this.#id(sel.mesh);
      return Number.isInteger(sel.stamp) && sel.stamp === meshAdds(this).stamp(sel.mesh);
    } catch {
      return false;
    }
  }

  /** Reads the mesh's topology and checks `sel` against its stamp. */
  #selectionTopology(sel: VertexSelection): ReturnType<typeof buildTopology> {
    this.#id(sel.mesh);
    checkSelection(sel, sel.mesh, meshAdds(this).stamp(sel.mesh));
    const views = this.views(sel.mesh);
    return buildTopology(views.indices().slice(), this.vertexSlots(sel.mesh));
  }

  /**
   * Grows a selection by `steps` rings of edge neighbours (staying on live
   * vertices). The result carries the current stamp, so a fresh selection
   * can be grown right after an edit. `steps` 0 returns an equal copy.
   *
   * @throws `STALE_SELECTION` when the mesh changed since the selection;
   * `UNKNOWN_MESH` for a removed mesh.
   */
  selectGrow(sel: VertexSelection, steps = 1): VertexSelection {
    const topology = this.#selectionTopology(sel);
    return { mesh: sel.mesh, vertices: Uint32Array.from(growIds(topology, sel.vertices, steps)), stamp: meshAdds(this).stamp(sel.mesh) };
  }

  /**
   * Shrinks a selection by `steps` rings, dropping the members with a live
   * neighbour outside the set. Interior selections (no boundary) survive
   * unchanged; shrinking past the core gives an empty (still valid)
   * selection.
   *
   * @throws `STALE_SELECTION` when the mesh changed since the selection;
   * `UNKNOWN_MESH` for a removed mesh.
   */
  selectShrink(sel: VertexSelection, steps = 1): VertexSelection {
    const topology = this.#selectionTopology(sel);
    return { mesh: sel.mesh, vertices: Uint32Array.from(shrinkIds(topology, sel.vertices, steps)), stamp: meshAdds(this).stamp(sel.mesh) };
  }

  /**
   * Inverts a selection: every live vertex outside it. The result carries
   * the current stamp.
   *
   * @throws `STALE_SELECTION` when the mesh changed since the selection;
   * `UNKNOWN_MESH` for a removed mesh.
   */
  selectInvert(sel: VertexSelection): VertexSelection {
    const topology = this.#selectionTopology(sel);
    const inSet = new Set(sel.vertices);
    const out: number[] = [];
    for (let v = 0; v < topology.used.length; v++) {
      if (topology.used[v] === 1 && !inSet.has(v)) {
        out.push(v);
      }
    }
    return { mesh: sel.mesh, vertices: Uint32Array.from(out), stamp: meshAdds(this).stamp(sel.mesh) };
  }

  /**
   * Isolates a selection: removes the triangles fully outside it (no
   * selected vertex), one undo step. Boundary triangles with at least one
   * selected vertex stay. An empty selection selects nothing to keep and
   * throws `INVALID_ARGUMENT` rather than clearing the mesh.
   *
   * @throws `STALE_SELECTION` when the mesh changed since the selection;
   * `UNKNOWN_MESH` for a removed mesh.
   */
  isolate(mesh: MeshHandle, sel: VertexSelection): IsolateReport {
    this.#id(mesh);
    checkSelection(sel, mesh, meshAdds(this).stamp(mesh));
    if (sel.vertices.length === 0) {
      throw invalid("isolate needs a non-empty selection");
    }
    const inSet = new Set(sel.vertices);
    const views = this.views(mesh);
    const indices = views.indices().slice();
    const drop: number[] = [];
    for (let t = 0; t * 3 + 2 < indices.length; t++) {
      const a = indices[t * 3];
      const b = indices[t * 3 + 1];
      const c = indices[t * 3 + 2];
      if (a === 0 && b === 0 && c === 0) {
        continue;
      }
      if (!inSet.has(a) && !inSet.has(b) && !inSet.has(c)) {
        drop.push(t);
      }
    }
    if (drop.length > 0) {
      this.edit(mesh, [{ op: "removeTriangles", triangles: Uint32Array.from(drop) }]);
    }
    return {
      removedTriangles: drop.length,
      selection: { mesh, vertices: sel.vertices.slice(), stamp: meshAdds(this).stamp(mesh) },
    };
  }

  // ---- Fields and colours ----

  /**
   * Adds a signed distance field: one value per vertex slot of `on`, the
   * distance to `to` as placed (negative inside), `Infinity` beyond
   * `maxDistance`, NaN for dead or unused vertices. With several meshes in
   * `to`, the smallest over them, ties going to the earliest. It follows
   * edits and placements by the mesh modes, like normals. Removing a mesh of
   * `to` removes it from the field, or the field with its last target.
   *
   * @deprecated Use `scene.inspect.addDistanceField()` instead.
   * @throws `INVALID_ARGUMENT` when `to` is empty, holds `on` or a mesh twice, `maxDistance` is negative or NaN, or the name is taken.
   */
  addDistanceField(desc: DistanceFieldDesc): FieldHandle {
    return this.#addField(desc, false);
  }

  /**
   * Adds a per-vertex wall-thickness field: one value per vertex slot of
   * `on`, the distance to the opposite surface along the vertex's smooth
   * normal, in world units. Open sheets and rims read NaN, hits beyond
   * `maxDistance` read `Infinity`. It follows edits and placements by the
   * mesh modes, like normals, and colours like any field.
   *
   * @deprecated Use `scene.inspect.addThicknessField()` instead.
   * @throws `INVALID_ARGUMENT` when `maxDistance` is negative or NaN, or the name is taken.
   */
  addThicknessField(desc: ThicknessFieldDesc): FieldHandle {
    const s = this.#scene();
    const ids = this.#flatIds([desc.on]);
    if (typeof desc.name !== "string") {
      throw invalid("name must be a string");
    }
    const raw = call(() => s.add_thickness_field(desc.name, ids, desc.maxDistance));
    return this.#rawHandle(this.#fields, () => new FieldHandle(), raw);
  }

  /**
   * Adds a per-vertex curvature field: one value per vertex slot of `on`,
   * the signed mean curvature there, in 1/world-units (positive on domes,
   * negative in bowls, zero on flats). It follows edits and placements by
   * the mesh modes, like normals, and colours like any field.
   *
   * @deprecated Use `scene.inspect.addCurvatureField()` instead.
   * @throws `INVALID_ARGUMENT` when the name is taken.
   */
  addCurvatureField(desc: CurvatureFieldDesc): FieldHandle {
    const s = this.#scene();
    const ids = this.#flatIds([desc.on]);
    if (typeof desc.name !== "string") {
      throw invalid("name must be a string");
    }
    const raw = call(() => s.add_curvature_field(desc.name, ids));
    return this.#rawHandle(this.#fields, () => new FieldHandle(), raw);
  }

  /** `addDistanceField`, or with `deferred` its internal variant that computes nothing yet. */
  #addField(desc: DistanceFieldDesc, deferred: boolean): FieldHandle {
    const s = this.#scene();
    const ids = this.#flatIds([desc.on, ...targetsOf(desc.to)]);
    const sign = codeIn(SIGNS, desc.sign ?? "auto", "sign");
    if (typeof desc.name !== "string") {
      throw invalid("name must be a string");
    }
    const raw = call(() =>
      deferred
        ? s.add_distance_field_deferred(desc.name, ids, desc.maxDistance, sign)
        : s.add_distance_field(desc.name, ids, desc.maxDistance, sign),
    );
    return this.#rawHandle(this.#fields, () => new FieldHandle(), raw);
  }

  /** Removes a field, and a colouring by it. Its handle then gives `UNKNOWN_FIELD`. */
  removeField(field: FieldHandle): void {
    const raw = this.#field(field);
    call(() => this.#scene().remove_field(raw));
  }

  /**
   * A zero-copy view of the field's values as of its last update, one per
   * vertex slot. Like render views, it is only valid until the next call
   * that may allocate (a kept one may read other data or be empty): get it
   * right before use.
   */
  fieldValues(field: FieldHandle): Float32Array {
    const raw = this.#field(field);
    const s = this.#peek();
    const ptr = call(() => s.field_values_ptr(raw));
    const view = new Float32Array(wasmMemory().buffer, ptr, call(() => s.field_values_len(raw)));
    return this.#guard === undefined ? view : this.#guard.wrap(view);
  }

  /**
   * Per vertex slot, the index in {@link Scene.fieldTargets} of the target
   * the field's value came from, or `0xffffffff` for none (`Infinity` or
   * NaN). A copy, as of the field's last update.
   */
  fieldNearest(field: FieldHandle): Uint32Array {
    const raw = this.#field(field);
    return call(() => this.#peek().field_nearest(raw));
  }

  /** The field's target meshes, in index order (a removed target leaves the list). */
  fieldTargets(field: FieldHandle): MeshHandle[] {
    const raw = this.#field(field);
    const flat = call(() => this.#peek().field_targets(raw));
    const out: MeshHandle[] = [];
    for (let i = 0; i < flat.length; i += 2) {
      out.push(this.#meshHandle(flat[i], flat[i + 1]));
    }
    return out;
  }

  /**
   * What the sign data found out about each of the field's targets, in the
   * order of {@link Scene.fieldTargets}.
   */
  fieldTargetStatus(field: FieldHandle): FieldStatus["sign"][] {
    const raw = this.#field(field);
    const st = call(() => this.#peek().field_target_status(raw));
    const out: FieldStatus["sign"][] = [];
    for (let i = 0; i < st.length; i += 5) {
      out.push({
        mode: st[i] === 2 ? "winding" : "pseudonormal",
        closed: st[i + 1] === 1,
        consistentOrientation: st[i + 2] === 1,
        nonManifoldVertices: st[i + 3],
        degenerateTriangles: st[i + 4],
      });
    }
    return out;
  }

  /**
   * Whether the field is current, and what its sign data found out about the
   * target meshes, together (see {@link FieldStatus.sign}).
   */
  fieldStatus(field: FieldHandle): FieldStatus {
    const raw = this.#field(field);
    const st = call(() => this.#peek().field_status(raw));
    return {
      current: st[0] === 1,
      sign: {
        mode: st[1] === 2 ? "winding" : "pseudonormal",
        closed: st[2] === 1,
        consistentOrientation: st[3] === 1,
        nonManifoldVertices: st[4],
        degenerateTriangles: st[5],
      },
    };
  }

  /**
   * Colours a mesh from one of its fields (`views(mesh).colors()`), or turns
   * colouring off with `null`, after which `colors()` returns `null`. Every
   * vertex is recoloured and reported as `"all"`; later field updates (edits,
   * drags) report only the vertices whose colour may change. A display
   * setting: never recorded in history.
   *
   * @throws `INVALID_ARGUMENT` when the field is not on `mesh` or the rule is invalid; `UNKNOWN_FIELD`.
   */
  setColoring(mesh: MeshHandle, rule: ColorRule | null): void {
    const { index, generation } = this.#id(mesh);
    if (rule === null) {
      call(() => this.#scene().clear_coloring(index, generation));
      this.#rules.delete(mesh);
      return;
    }
    const field = this.#field(rule.field);
    const { map, values } = encodeRule(rule);
    call(() => this.#scene().set_coloring(index, generation, field, map, values));
    // A copy: later changes to the caller's object do not leak in.
    this.#rules.set(mesh, copyRule(rule));
  }

  /**
   * The rule the mesh is coloured by (a frozen copy of the one given to
   * {@link Scene.setColoring}, the same object on every read), or `null`
   * without colouring (never set, turned off, or its field removed).
   *
   * @throws `UNKNOWN_MESH`.
   */
  coloring(mesh: MeshHandle): ColorRule | null {
    const { index, generation } = this.#id(mesh);
    // Removing the field ends the colouring in the engine.
    const on = call(() => this.#peek().values_ptr(index, generation)) !== 0;
    return on ? (this.#rules.get(mesh) ?? null) : null;
  }

  // ---- Stepped mesh adds (internal: see meshAdds) ----

  static {
    meshAddsOf = (scene) => ({
      beginUpload: (vertices, triangles, options = {}) => {
        const s = scene.#scene();
        const mode = modeCode(options.mode ?? "eager");
        const origin = options.origin === undefined ? undefined : Float64Array.from(options.origin);
        return call(() => s.begin_add_mesh_upload(vertices, triangles, origin, mode, options.normals ?? true));
      },
      pushPositions: (token, chunk) => call(() => scene.#scene().add_mesh_push_positions(token, chunk)),
      pushIndices: (token, chunk) => call(() => scene.#scene().add_mesh_push_indices(token, chunk)),
      pushUvs: (token, chunk) => call(() => scene.#scene().add_mesh_push_uvs(token, chunk)),
      step: (token, budget) => call(() => scene.#scene().add_mesh_step(token, budget)),
      buffers: (token) => {
        const [pp, pl, np, nl, ip, il] = call(() => scene.#peek().add_mesh_buffers(token));
        const memory = wasmMemory().buffer;
        return {
          positions: new Float32Array(memory, pp, pl),
          normals: np === 0 ? null : new Float32Array(memory, np, nl),
          indices: new Uint32Array(memory, ip, il),
        };
      },
      finish: (token) => {
        const id = call(() => scene.#scene().finish_add_mesh(token));
        return scene.#meshHandle(id[0], id[1]);
      },
      stamp: (mesh) => {
        const { index, generation } = scene.#id(mesh);
        return call(() => scene.#peek().content_stamp(index, generation));
      },
      drop: (token) => call(() => scene.#peek().drop_add_mesh(token)),
    });
  }

  // ---- The open history step (internal: see openStep) ----

  static {
    openStepOf = (scene) => ({
      mark: () => {
        const s = scene.#scene();
        call(() => s.mark_step());
      },
      revertToMark: () => {
        const s = scene.#scene();
        call(() => s.cancel_step_to_mark());
        scene.#settleHistory();
      },
    });
  }

  // ---- Stepped geodesic queries (internal: see geodesicSteps) ----

  static {
    geodesicStepsOf = (scene) => ({
      begin: (mesh, sources, options = {}) => {
        const { index, generation } = scene.#id(mesh);
        const src = normalizeSourceVertices(sources);
        const norm = normalizeGeodesicOptions(options);
        return call(() =>
          scene
            .#peek()
            .begin_geodesic_distances(
              index,
              generation,
              src,
              GEODESIC_METHOD_CODES[norm.method],
              optional(norm.maxDistance, "maxDistance"),
              optional(norm.timeStepScale, "timeStepScale"),
            ),
        );
      },
      step: (token, work) => call(() => scene.#peek().step_geodesic_distances(token, work)),
      finish: (token) => call(() => scene.#peek().finish_geodesic_distances(token)),
      drop: (token) => call(() => scene.#peek().drop_geodesic_distances(token)),
    });
  }

  // ---- Stepped field updates (internal: see fieldSteps) ----

  static {
    fieldStepsOf = (scene) => ({
      setDefer: (on) => call(() => scene.#peek().set_defer_fields(on)),
      step: (points) => {
        const s = scene.#scene();
        const state = call(() => s.field_step(points));
        return state === 0 ? "idle" : state === 1 ? "pending" : "done";
      },
      addDeferred: (desc) => scene.#addField(desc, true),
      stepField: (field, points) => {
        const raw = scene.#field(field);
        const s = scene.#scene();
        const state = call(() => s.field_step_field(raw, points));
        return state === 0 ? "idle" : state === 1 ? "pending" : "done";
      },
      withdraw: (field) => {
        const raw = scene.#field(field);
        return call(() => scene.#scene().withdraw_field(raw));
      },
      abandon: () => call(() => scene.#peek().abandon_field_step()),
      meshes: () => {
        const flat = call(() => scene.#peek().field_step_meshes());
        const out: MeshHandle[] = [];
        for (let k = 0; k < flat.length; k += 2) {
          out.push(scene.#meshHandle(flat[k], flat[k + 1]));
        }
        return out;
      },
    });
  }

  // ---- Sections ----

  /**
   * Adds a plane section of `meshes`. Results of `"eager"` meshes are computed
   * right away; others on {@link Scene.updateSections} or `flush()`.
   *
   * @throws `INVALID_ARGUMENT` for a zero normal or a mesh listed twice.
   */
  addSection(desc: SectionDesc): SectionHandle {
    const s = this.#scene();
    const plane = this.#plane(desc.plane);
    const meshes = this.#flatIds(desc.meshes);
    const raw = call(() => s.add_section(plane, meshes, desc.fill ?? false));
    return this.#rawHandle(this.#sections, () => new SectionHandle(), raw);
  }

  /** Moves a section's plane. */
  setSectionPlane(section: SectionHandle, plane: SectionPlane): void {
    const raw = this.#section(section);
    const p = this.#plane(plane);
    call(() => this.#scene().set_section_plane(raw, p));
  }

  /**
   * A section's plane as last set by {@link Scene.addSection} or
   * {@link Scene.setSectionPlane}, the normal normalised. Results not yet
   * recomputed (`"stale"`) may still be cut with an earlier plane.
   */
  sectionPlane(section: SectionHandle): SectionPlane {
    const raw = this.#section(section);
    const p = call(() => this.#peek().section_desc_plane(raw));
    return { origin: vec3At(p, 0), normal: vec3At(p, 3) };
  }

  /** Changes the meshes a section cuts. */
  setSectionMeshes(section: SectionHandle, meshes: readonly MeshHandle[]): void {
    const raw = this.#section(section);
    const ids = this.#flatIds(meshes);
    call(() => this.#scene().set_section_meshes(raw, ids));
  }

  /** Turns a section's fill on or off. */
  setSectionFill(section: SectionHandle, fill: boolean): void {
    const raw = this.#section(section);
    call(() => this.#scene().set_section_fill(raw, fill));
  }

  /** Removes a section. Its handle then gives `UNKNOWN_SECTION`. */
  removeSection(section: SectionHandle): void {
    const raw = this.#section(section);
    call(() => this.#scene().remove_section(raw));
  }

  /** Computes every stale section result, whatever the mesh modes. */
  updateSections(): void {
    const s = this.#scene();
    call(() => s.update_sections());
  }

  /**
   * A section's result for one of its meshes as of its last computation
   * (empty before the first), copied, in world coordinates.
   *
   * @throws `INVALID_ARGUMENT` when the section does not cut `mesh`.
   */
  section(section: SectionHandle, mesh: MeshHandle): SectionResult {
    const raw = this.#section(section);
    const { index, generation } = this.#id(mesh);
    const r = call(() => this.#peek().section(raw, index, generation));
    const contours: SectionContour[] = [];
    let at = 4;
    for (let k = 0; k < r[3]; k++) {
      const n = 3 * r[at + 1];
      const points64 = r.slice(at + 2, at + 2 + n);
      contours.push({ closed: r[at] === 1, points: Float32Array.from(points64), points64 });
      at += 2 + n;
    }
    const result: SectionResult = {
      status: r[0] === 0 ? "current" : "stale",
      contours,
      length: r[1],
      area: r[2],
    };
    if (r[at] === 1) {
      const np = 3 * r[at + 1];
      const positions64 = r.slice(at + 2, at + 2 + np);
      const positions = Float32Array.from(positions64);
      at += 2 + np;
      const indices = Uint32Array.from(r.subarray(at + 1, at + 1 + 3 * r[at]));
      result.fill = { positions, positions64, indices };
    }
    return result;
  }

  /**
   * The closest pair between two meshes' contours in a section, measured in
   * the plane, or `null` when either has none or their results were cut with
   * different planes (call {@link Scene.updateSections} first).
   */
  sectionGap(section: SectionHandle, a: MeshHandle, b: MeshHandle): SectionGap | null {
    const raw = this.#section(section);
    const ia = this.#id(a);
    const ib = this.#id(b);
    const g = call(() =>
      this.#scene().section_gap(raw, ia.index, ia.generation, ib.index, ib.generation),
    );
    return g.length === 0 ? null : { distance: g[0], a: vec3At(g, 1), b: vec3At(g, 4) };
  }

  #hasNormals(index: number, generation: number): boolean {
    const s = this.#peek();
    return s.normals_len(index, generation) > 0 || s.vertex_count(index, generation) === 0;
  }

  // ---- #233 Face Selection ----

  /**
   * Selects triangles enclosed by or intersecting a screen-space rectangle or lasso in NDC. The
   * camera is in world coordinates and taken in `f64`: see {@link ScreenSelectOptions.viewProj}.
   */
  selectFacesScreen(mesh: MeshHandle, shape: ScreenSelectionShape, options: ScreenSelectOptions): Uint32Array {
    const { index, generation } = this.#id(mesh);
    const n = normalizeScreenSelectArgs(shape, options);
    return call(() =>
      this.#scene().select_faces_screen(
        index,
        generation,
        n.shapeKind,
        n.shapeData,
        n.viewProj,
        Float64Array.from(n.cameraOrigin),
        Float64Array.from(n.cameraForward),
        n.isOrthographic,
        n.visibleOnly,
        n.rejectBackfaces,
        n.includeTouching,
      ),
    );
  }

  /** Selects triangles intersecting a world-space sphere (optionally restricted by a normal cone). */
  selectFacesInSphere(
    mesh: MeshHandle,
    center: Readonly<Vec3>,
    radius: number,
    normalCone?: FaceSelectionNormalCone,
  ): Uint32Array {
    const { index, generation } = this.#id(mesh);
    const n = normalizeSelectInSphereArgs(center, radius, normalCone);
    return call(() =>
      this.#scene().select_faces_in_sphere(index, generation, n.center, n.radius, n.normal, n.coneAngleRad),
    );
  }

  /** Flood-fills triangles across edges whose dihedral angle does not exceed `maxDihedralRad`. */
  selectByCreaseAngle(mesh: MeshHandle, seedTri: number, maxDihedralRad: number): Uint32Array {
    const { index, generation } = this.#id(mesh);
    return call(() =>
      this.#peek().select_by_crease_angle(
        index,
        generation,
        checkU32Arg(seedTri, "seedTri"),
        checkNonNegativeArg(maxDihedralRad, "maxDihedralRad"),
      ),
    );
  }

  /** Selects the edge-connected shell containing `seedTri`. */
  selectConnectedShell(mesh: MeshHandle, seedTri: number): Uint32Array {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#peek().select_connected_shell(index, generation, checkU32Arg(seedTri, "seedTri")));
  }

  /** Selects small edge-connected face islands bounded by `maxFaceCount` and optional `maxArea`. */
  selectSmallFaceIslands(mesh: MeshHandle, maxFaceCount: number, maxArea?: number): Uint32Array {
    const { index, generation } = this.#id(mesh);
    const n = normalizeSelectSmallIslandsArgs(maxFaceCount, maxArea);
    return call(() => this.#peek().select_small_face_islands(index, generation, n.maxFaceCount, n.maxArea));
  }

  /** Expands `selectedTris` outward by `rings` topological rings. */
  growFaceSelection(
    mesh: MeshHandle,
    selectedTris: Indices,
    rings = 1,
    adjacency: AdjacencyKind = "edge",
  ): Uint32Array {
    const { index, generation } = this.#id(mesh);
    const n = normalizeGrowShrinkArgs(selectedTris, rings, adjacency);
    return call(() => this.#peek().grow_face_selection(index, generation, n.selectedTris, n.rings, n.adjacency));
  }

  /** Erodes `selectedTris` inward by `rings` topological rings. */
  shrinkFaceSelection(
    mesh: MeshHandle,
    selectedTris: Indices,
    rings = 1,
    adjacency: AdjacencyKind = "edge",
  ): Uint32Array {
    const { index, generation } = this.#id(mesh);
    const n = normalizeGrowShrinkArgs(selectedTris, rings, adjacency);
    return call(() => this.#peek().shrink_face_selection(index, generation, n.selectedTris, n.rings, n.adjacency));
  }

  /** Fills interior unselected triangle holes up to `maxHoleTris`. */
  fillSelectionHoles(mesh: MeshHandle, selectedTris: Indices, maxHoleTris: number): Uint32Array {
    const { index, generation } = this.#id(mesh);
    return call(() =>
      this.#peek().fill_selection_holes(
        index,
        generation,
        normalizeU32Selection(selectedTris),
        checkU32Arg(maxHoleTris, "maxHoleTris"),
      ),
    );
  }

  /** Smooths jagged boundaries of a face selection via majority-neighbor voting. */
  smoothSelectionBoundary(mesh: MeshHandle, selectedTris: Indices, iterations = 1): Uint32Array {
    const { index, generation } = this.#id(mesh);
    return call(() =>
      this.#peek().smooth_selection_boundary(
        index,
        generation,
        normalizeU32Selection(selectedTris),
        checkU32Arg(iterations, "iterations"),
      ),
    );
  }

  /** Converts a face selection into per-vertex `[0, 1]` coverage weights aligned with `vertexSlots()`. */
  faceSelectionToVertexMask(mesh: MeshHandle, selectedTris: Indices): Float32Array {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#peek().face_selection_to_vertex_mask(index, generation, normalizeU32Selection(selectedTris)));
  }

  /** Converts a per-vertex scalar mask into selected triangle indices. */
  vertexMaskToFaceSelection(
    mesh: MeshHandle,
    mask: Float32Array | ArrayLike<number>,
    threshold = 0.5,
    requireAllVertices = false,
  ): Uint32Array {
    const { index, generation } = this.#id(mesh);
    const n = normalizeVertexMaskSelectArgs(mask, threshold, requireAllVertices);
    return call(() =>
      this.#peek().vertex_mask_to_face_selection(index, generation, n.mask, n.threshold, n.requireAllVertices),
    );
  }

  /** Deletes `selectedTris` from `mesh` in one undo step. */
  deleteSelectedFaces(mesh: MeshHandle, selectedTris: Indices): FaceEditReport {
    const { index, generation } = this.#id(mesh);
    const raw = call(() => this.#scene().delete_selected_faces(index, generation, normalizeU32Selection(selectedTris)));
    return decodeFaceEditReport(raw);
  }

  /**
   * Extrudes `triangles` of `mesh`: moves them by `options.distance` (world
   * units) and builds side walls between where the selection's boundary was
   * and where it went, as one undo step. A closed, consistently wound mesh
   * stays closed and consistently wound.
   *
   * Each region of the selection moves along its average normal by default;
   * see {@link ExtrudeFacesOptions.direction}. Selections with holes get walls
   * around them, and regions that touch at a vertex separate there. Selected
   * edges on the mesh's open boundary get walls too. The triangles keep their
   * slots and are the moved faces, so the same selection extrudes them again.
   *
   * Self-intersections of the result are reported, not refused: pushing a
   * face through the other side of a thin part, say, gives a closed mesh that
   * crosses itself.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for an empty selection, a slot
   *   without a live triangle, a distance or direction that is zero or not
   *   finite, a selected edge shared by three or more triangles, selected
   *   triangles wound against each other, or a region whose normals cancel out
   *   (give a direction then); `UNKNOWN_MESH` for a removed mesh. The mesh is
   *   unchanged on error.
   */
  extrudeFaces(mesh: MeshHandle, triangles: Indices, options: ExtrudeFacesOptions): ExtrudeFacesResult {
    const { index, generation } = this.#id(mesh);
    const tris = normalizeU32Selection(triangles, "triangles");
    const { distance, mode, direction, check } = extrudeFacesArgs(options);
    return decodeExtrudeFaces(
      call(() => this.#scene().extrude_faces(index, generation, tris, distance, mode, direction, check)),
    );
  }

  /**
   * Turns an open surface into a solid, as one undo step: runs boundary loops
   * of `mesh` along a world direction (down by default) to a flat plane
   * perpendicular to it, joins each with a wall and closes it with a flat cap.
   * The plane is at `options.height`, or `options.offset` past the mesh's
   * furthest vertex.
   *
   * By default only the longest loop is extruded, so fill smaller holes first
   * (or pass `loops: "all"`, which makes them holes through the solid). A
   * surface that faces the base is turned around, so that the solid faces
   * outward ({@link ExtrudeBaseResult.flipped}).
   *
   * Self-intersections of the result are reported, not refused: a plane that
   * cuts through the surface, say.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` when the mesh has no boundary
   *   loop, a loop is open or not clean (orient or repair the mesh first), a
   *   boundary vertex does not lie before the plane, or a loop's outline on
   *   the plane crosses itself; `STALE_LOOPS` for a loop id that matches no
   *   loop; `UNKNOWN_MESH` for a removed mesh. The mesh is unchanged on error.
   */
  extrudeBase(mesh: MeshHandle, options: ExtrudeBaseOptions): ExtrudeBaseResult {
    const { index, generation } = this.#id(mesh);
    const a = extrudeBaseArgs(options);
    return decodeExtrudeBase(
      call(() =>
        this.#scene().extrude_base(index, generation, a.direction, a.plane, a.value, a.which, a.loops, a.refine, a.check),
      ),
    );
  }

  /**
   * Extracts `selectedTris` into a new standalone mesh preserving exact world
   * coordinates, as one undo step: {@link Scene.undo} removes the new mesh and
   * {@link Scene.redo} brings it back with the same handle.
   */
  extractSelectedFaces(mesh: MeshHandle, selectedTris: Indices, options: { normals?: boolean } = {}): MeshHandle {
    const { index, generation } = this.#id(mesh);
    const normals = checkBooleanArg(options.normals, this.#hasNormals(index, generation), "normals");
    const id = call(() =>
      this.#scene().extract_selected_faces(index, generation, normalizeU32Selection(selectedTris), normals),
    );
    return this.#meshHandle(id[0], id[1]);
  }

  /**
   * Splits `selectedTris` off into a new detached mesh and removes them from
   * `mesh`, as one undo step: {@link Scene.undo} makes `mesh` whole again and
   * removes the new mesh, which {@link Scene.redo} brings back with the same
   * handle.
   */
  splitSelectedFaces(mesh: MeshHandle, selectedTris: Indices, options: { normals?: boolean } = {}): SplitFacesReport {
    const { index, generation } = this.#id(mesh);
    const normals = checkBooleanArg(options.normals, this.#hasNormals(index, generation), "normals");
    const raw = call(() =>
      this.#scene().split_selected_faces(index, generation, normalizeU32Selection(selectedTris), normals),
    );
    return {
      detached: this.#meshHandle(raw[0], raw[1]),
      removedTriangles: raw[2],
      removedVertices: raw[3],
    };
  }

  // ---- #193 Free-Form Deformation ----

  /**
   * Builds a zero-offset FFD lattice around `mesh`, in its local coordinates
   * and along its own axes; `padding` is in its own units.
   */
  buildFfdLattice(
    mesh: MeshHandle,
    dims: readonly [number, number, number],
    basis: FfdBasisInput = "bernstein",
    padding = 0,
  ): FfdLatticeData {
    const { index, generation } = this.#id(mesh);
    const n = normalizeBuildFfdLatticeArgs(dims, basis, padding);
    return decodeFfdLattice(call(() => this.#peek().build_ffd_lattice(index, generation, n.dims, n.basis, n.padding)));
  }

  /** Applies Free-Form Deformation (FFD) in one undo step. */
  applyFfd(mesh: MeshHandle, options: FfdOptions): FreeformReport {
    const { index, generation } = this.#id(mesh);
    const n = normalizeFfdArgs(options);
    return decodeFreeformReport(
      call(() =>
        this.#scene().apply_ffd(
          index,
          generation,
          n.dims,
          n.basis,
          n.frame15,
          n.offsets,
          n.outsideMode,
          n.regionCenter,
          n.regionRadius,
          n.vertices,
          n.protectedVerts,
          n.protectionWeights,
        ),
      ),
    );
  }

  /** Applies As-Rigid-As-Possible (ARAP) surface deformation in one undo step. */
  applyArap(mesh: MeshHandle, options: ArapOptions): FreeformReport {
    const { index, generation } = this.#id(mesh);
    const n = normalizeArapArgs(options);
    return decodeFreeformReport(
      call(() =>
        this.#scene().apply_arap(
          index,
          generation,
          n.anchorVerts,
          n.anchorPos,
          n.anchorHasPos,
          n.handleVerts,
          n.handleTargets,
          n.weights,
          n.solver,
          n.iterations,
          n.tolerance,
          n.regionCenter,
          n.regionRadius,
          n.vertices,
          n.protectedVerts,
          n.protectionWeights,
        ),
      ),
    );
  }

  /** Applies a regularized elastic Kelvinlet deformation in one undo step. */
  applyKelvinlet(mesh: MeshHandle, options: KelvinletOptions): FreeformReport {
    const { index, generation } = this.#id(mesh);
    const n = normalizeKelvinletArgs(options);
    return decodeFreeformReport(
      call(() =>
        this.#scene().apply_kelvinlet(
          index,
          generation,
          n.center,
          n.loadKind,
          n.loadData,
          n.epsilon,
          n.nu,
          n.mu,
          n.scaleMode,
          n.scaleAlpha,
          n.symX,
          n.symY,
          n.symZ,
          n.regionCenter,
          n.regionRadius,
          n.vertices,
          n.protectedVerts,
          n.protectionWeights,
        ),
      ),
    );
  }

  /** Runs an XPBD soft-body solve with optional self-collision handling in one undo step. */
  applyXpbd(mesh: MeshHandle, options: XpbdOptions): FreeformReport {
    const { index, generation } = this.#id(mesh);
    const n = normalizeXpbdArgs(options);
    return decodeFreeformReport(
      call(() =>
        this.#scene().apply_xpbd(
          index,
          generation,
          n.substeps,
          n.iterations,
          n.dt,
          n.stretchCompliance,
          n.bendCompliance,
          n.volumeCompliance,
          n.damping,
          n.gravity,
          n.pinVerts,
          n.pinTargets,
          n.handleVerts,
          n.handleTargets,
          n.handleCompliances,
          n.selfCollision,
          n.collisionThickness,
          n.protectedVerts,
          n.protectionWeights,
        ),
      ),
    );
  }

  // ---- #194 Inter-Object Collision ----

  /** Sets the scene's fallback inter-object collision rule. */
  setDefaultCollisionRule(rule: CollisionRuleInput): void {
    const flat = encodeCollisionRule(normalizeCollisionRule(rule));
    call(() => this.#scene().set_default_collision_rule(flat));
  }

  /** Returns the scene's fallback inter-object collision rule. */
  defaultCollisionRule(): CollisionRule {
    return decodeCollisionRule(call(() => this.#peek().default_collision_rule()));
  }

  /** Configures the collision response rule for unordered pair `(a, b)`. */
  setCollisionRule(a: MeshHandle, b: MeshHandle, rule: CollisionRuleInput): void {
    const ia = this.#id(a);
    const ib = this.#id(b);
    const flat = encodeCollisionRule(normalizeCollisionRule(rule));
    call(() => this.#scene().set_collision_rule(ia.index, ia.generation, ib.index, ib.generation, flat));
  }

  /** Clears any pair-specific collision override for `(a, b)`, returning `true` if one existed. */
  clearCollisionRule(a: MeshHandle, b: MeshHandle): boolean {
    const ia = this.#id(a);
    const ib = this.#id(b);
    return call(() => this.#scene().clear_collision_rule(ia.index, ia.generation, ib.index, ib.generation));
  }

  /** Returns the effective collision rule for `(a, b)`. */
  collisionRule(a: MeshHandle, b: MeshHandle): CollisionRule {
    const ia = this.#id(a);
    const ib = this.#id(b);
    return decodeCollisionRule(call(() => this.#peek().collision_rule(ia.index, ia.generation, ib.index, ib.generation)));
  }

  /** True when `mesh` participates in at least one active non-passThrough collision rule. */
  hasActiveCollisionResponse(mesh: MeshHandle): boolean {
    const { index, generation } = this.#id(mesh);
    return call(() => this.#peek().has_active_collision_response(index, generation));
  }

  /** Moves `mesh` toward `placement` with inter-object collision detection and response. */
  moveWithCollision(mesh: MeshHandle, placement: PlacementInput, isRelease = false): CollisionStepReport {
    const { index, generation } = this.#id(mesh);
    const n = normalizePlacementInputArgs(placement);
    const scale: Vec3 = n.scale ? [n.scale[0], n.scale[1], n.scale[2]] : (this.placement(mesh).scale ?? [1, 1, 1]);
    const raw = call(() =>
      this.#scene().move_with_collision(
        index,
        generation,
        n.rotation,
        n.translation,
        n.scale,
        checkBooleanArg(isRelease, false, "isRelease"),
      ),
    );
    return decodeCollisionStepReport(raw, (i, g) => this.#meshHandle(i, g), scale);
  }

  /** Finalizes queued release actions (deferred cuts, elastic recovery) for `mesh`. */
  commitCollisionInteraction(mesh: MeshHandle): CollisionStepReport {
    const { index, generation } = this.#id(mesh);
    const scale = this.placement(mesh).scale;
    const raw = call(() => this.#scene().commit_collision_interaction(index, generation));
    return decodeCollisionStepReport(raw, (i, g) => this.#meshHandle(i, g), scale);
  }

  // ---- #234 Primitive Fit, Contours & Point Cloud ----

  /**
   * Fits a geometric primitive (`plane`, `sphere`, `cylinder`, `cone`, or
   * `auto`) in world space, as precisely far from the world origin as near it.
   */
  fitPrimitive(mesh: MeshHandle, options: FitPrimitiveOptions = {}): FittedPrimitiveReport {
    const { index, generation } = this.#id(mesh);
    const n = normalizeFitPrimitiveArgs(options);
    return decodeFitPrimitiveReport(
      call(() =>
        this.#peek().fit_primitive(
          index,
          generation,
          n.subsetTris,
          n.kind,
          n.inlierThreshold,
          n.ransacIterations,
          n.lmIterations,
          n.seed,
          n.minInlierRatio,
          n.normalWeight,
        ),
      ),
    );
  }

  /** Rigidly aligns `mesh`'s fitted datum onto `targetAxis` and `targetOrigin` in one undo step. */
  alignToFittedPrimitive(
    mesh: MeshHandle,
    primitive: FittedPrimitive,
    targetAxis: Readonly<Vec3>,
    targetOrigin: Readonly<Vec3>,
  ): Placement {
    const { index, generation } = this.#id(mesh);
    const n = normalizeAlignToPrimitiveArgs(primitive, targetAxis, targetOrigin);
    return decodePlacement15(
      call(() => this.#scene().align_to_fitted_primitive(index, generation, n.prim9, n.targetAxis, n.targetOrigin)),
    );
  }

  /**
   * Slices world-space planar contours through `mesh`, as precisely far from
   * the world origin as near it: take the points from `points3d64` there
   * (`points3d` is `f32`). `origin` may be anywhere on the plane.
   */
  sliceContours(mesh: MeshHandle, origin: Readonly<Vec3>, normal: Readonly<Vec3>): ContourSlice {
    const { index, generation } = this.#id(mesh);
    const n = normalizeSliceContoursArgs(origin, normal);
    return decodeContourSlices(call(() => this.#peek().slice_contours(index, generation, n.origin, n.normal)))[0];
  }

  /** Slices an evenly spaced stack of `count` parallel contours through `mesh`, each as {@link Scene.sliceContours}. */
  sliceContourStack(
    mesh: MeshHandle,
    origin: Readonly<Vec3>,
    normal: Readonly<Vec3>,
    spacing: number,
    count: number,
  ): ContourSlice[] {
    const { index, generation } = this.#id(mesh);
    const n = normalizeSliceContourStackArgs(origin, normal, spacing, count);
    return decodeContourSlices(
      call(() => this.#peek().slice_contour_stack(index, generation, n.origin, n.normal, n.spacing, n.count)),
    );
  }

  /**
   * Reconstructs a triangle mesh from a packed point cloud and adds it to the
   * scene, as one undo step: {@link Scene.undo} removes it and
   * {@link Scene.redo} brings it back with the same handle.
   *
   * The cloud's `origin` is the mesh's {@link Scene.origin}. Without one, and
   * for a bare buffer, the positions are world positions in `f32`, which far
   * from the world origin are off by up to half of its steps (0.004 at 1e5):
   * see {@link PackedPointCloud} for clouds there.
   */
  reconstructPointCloud(
    cloud: PackedPointCloud | Float32Array,
    options: SurfaceReconstructOptions = {},
  ): MeshHandle {
    const buf = cloudBuffer(cloud);
    const at = cloudOrigin(cloud);
    const origin = at === undefined ? undefined : Float64Array.from(at);
    const n = normalizeReconstructArgs(options);
    const id = call(() =>
      this.#scene().reconstruct_point_cloud(buf, n.method, n.voxelSize, n.ballRadius, n.kNeighbors, n.normals, origin),
    );
    return this.#meshHandle(id[0], id[1]);
  }

  // ---- #236 Hollow, Drain Holes & Place Mesh ----

  /** Hollows `mesh` with optional per-vertex wall thickness modulation in one undo step. */
  hollowMesh(mesh: MeshHandle, options: HollowOptions): HollowReport {
    const { index, generation } = this.#id(mesh);
    const n = normalizeHollowArgs(options);
    return decodeHollowReport(
      call(() =>
        this.#scene().hollow_mesh(
          index,
          generation,
          n.wallThickness,
          n.backend,
          n.voxelSize,
          n.maxVoxels,
          n.maxCavityTriangles,
          n.minCavityVolume,
          n.modulationVerts,
          n.modulationWeights,
        ),
      ),
    );
  }

  /**
   * Plans the voxel grid of {@link Scene.latticeFill} for the same mesh and
   * options without running it: its dimensions, voxel size, voxel count,
   * estimated triangles and memory, the share of space the walls fill, and
   * whether the grid is within `maxVoxels`. Costs a few passes over the mesh
   * (tens of milliseconds at a million triangles), so it can follow a
   * settings form.
   *
   * @throws {FastMeshError} as {@link Scene.latticeFill}, except that the mesh
   *   is not checked for being closed, and that a grid over the limit comes
   *   back with `fits: false`.
   */
  latticePlan(mesh: MeshHandle, options: LatticeOptions): LatticePlan {
    const { index, generation } = this.#id(mesh);
    const values = encodeLatticeOptions(checkLatticeOptions(options, DEFAULT_LATTICE_MAX_VOXELS));
    return decodeLatticePlan(call(() => this.#scene().lattice_plan(index, generation, values)));
  }

  /**
   * Fills the inside of the closed, outward-wound `mesh`, or the cavity of a
   * hollowed one, with a lattice: walls of uniform thickness that follow a
   * gyroid, Schwarz P or diamond surface. One undo step.
   *
   * - Without a shell, filling the inside turns the mesh into an open
   *   lattice, cut off at its surface.
   * - With `shellThickness`, the mesh's surface is kept as it is, and the
   *   space between the walls is carved out from that depth on, so shell and
   *   walls are one solid.
   * - In a cavity, the walls grow out of the shell that is there, whose outer
   *   surface is kept as it is.
   *
   * The result is closed, manifold and free of self-intersections, as far as
   * the surface that is kept is. It is built on a voxel grid that follows
   * from the lengths, or from `voxelSize`: edges where walls meet the mesh's
   * surface are cut by a fraction of a voxel. {@link Scene.latticePlan}
   * reports the grid, the triangles and the memory beforehand, and
   * {@link Scene.latticePreview} shows the walls on a small grid.
   *
   * Lengths and volumes are measured in the world. The cells are aligned with
   * the mesh's own axes, around the middle of its bounds. Its UVs are
   * dropped. A lattice has many triangles (about 2,000 per gyroid cell at ten
   * voxels a cell, 12,000 at 25) and takes seconds at a few million: use
   * `WorkerScene.latticeFill` to keep the page live.
   *
   * @throws {FastMeshError} `INVALID_ARGUMENT` for bad options, a mesh that is
   *   not closed and consistently wound outward, `region: "cavity"` without
   *   a cavity, a grid over `maxVoxels` (the message has its size and
   *   memory) or too coarse for the walls, the shell, the cells or the wall
   *   around a cavity, or a lattice that leaves nothing, or nothing open;
   *   `UNKNOWN_MESH` for a removed mesh; `OUT_OF_MEMORY`. The mesh is
   *   unchanged on error.
   */
  latticeFill(mesh: MeshHandle, options: LatticeOptions): LatticeReport {
    const { index, generation } = this.#id(mesh);
    const values = encodeLatticeOptions(checkLatticeOptions(options, DEFAULT_LATTICE_MAX_VOXELS));
    return decodeLatticeReport(call(() => this.#scene().lattice_fill(index, generation, values)));
  }

  /**
   * The walls {@link Scene.latticeFill} would put into `mesh`, on a small
   * grid, without changing the mesh: buffers in its local frame, to draw at
   * its `matrix4`. The grid has at most `maxVoxels` voxels (default
   * {@link DEFAULT_LATTICE_PREVIEW_VOXELS}); walls it is too coarse for are
   * drawn two voxels thick (`plan.wallThickness`), and a part with too many
   * cells for it shows its middle only (`plan.cropped`). With a shell the
   * walls start at its inner face.
   *
   * @throws {FastMeshError} as {@link Scene.latticeFill}, except that the grid
   *   always fits and that a lattice without walls is an empty preview.
   */
  latticePreview(mesh: MeshHandle, options: LatticeOptions): LatticePreview {
    const { index, generation } = this.#id(mesh);
    const checked = checkLatticeOptions(options, DEFAULT_LATTICE_PREVIEW_VOXELS);
    const values = encodeLatticeOptions(checked);
    return decodeLatticePreview(
      call(() => this.#scene().lattice_preview(index, generation, values, checked.maxVoxels)),
    );
  }

  /**
   * Punches a tapered/chamfered drain hole in `mesh` (with optional plug
   * generation) in one undo step: {@link Scene.undo} fills the hole again and
   * removes the plug, which {@link Scene.redo} brings back with the same
   * handle.
   */
  punchDrainHole(mesh: MeshHandle, options: DrainHoleOptions): DrainHoleReport {
    const { index, generation } = this.#id(mesh);
    const n = normalizeDrainHoleArgs(options);
    const plugNormals = n.plugNormals ?? this.#hasNormals(index, generation);
    const raw = call(() =>
      this.#scene().punch_drain_hole(
        index,
        generation,
        n.surfacePoint,
        n.surfaceNormal,
        n.diameter,
        n.depth,
        n.outerChamfer,
        n.taperAngleDeg,
        n.segments,
        n.booleanMethod,
        n.fallbackBvhSdf,
        n.generatePlug,
        n.plugClearance,
        plugNormals,
      ),
    );
    return decodeDrainHoleReport(raw, (i, g) => this.#meshHandle(i, g));
  }

  /**
   * Places `stamp` onto `target` at a hit point/normal, optionally unioning/engraving/conformance-wrapping,
   * in one undo step. Kept separate, the placed stamp is a new mesh with the hit point as its
   * {@link Scene.origin}, which {@link Scene.undo} removes and {@link Scene.redo} brings back with
   * the same handle.
   *
   * The zero of the stamp's own coordinates goes to the hit point, or `options.stampAnchor`, which
   * says what happens with a stamp far from that zero. A `stampAnchor` far from the stamp puts it
   * as far from the hit point: kept separate (and not conforming) it is placed as precisely there,
   * around an origin of its own; merged into a target it has the precision of that mesh's `f32`
   * positions at that distance.
   */
  placeMesh(target: MeshHandle, stamp: MeshHandle, options: PlaceMeshOptions): PlaceMeshReport {
    const t = this.#id(target);
    const s = this.#id(stamp);
    const n = normalizePlaceMeshArgs(options);
    const normals = n.normals ?? this.#hasNormals(s.index, s.generation);
    const raw = call(() =>
      this.#scene().place_mesh(
        t.index,
        t.generation,
        s.index,
        s.generation,
        n.hitPoint,
        n.hitNormal,
        n.upAxis,
        n.twistAngleRad,
        n.uniformScale,
        n.embedDepth,
        n.mode,
        n.conformToSurface,
        n.booleanMethod,
        normals,
        n.stampAnchor,
      ),
    );
    return decodePlaceMeshReport(raw, (i, g) => this.#meshHandle(i, g));
  }
}
