// Messages between the main-thread `WorkerScene` and the Worker-side engine.
// Everything here survives structured clone; bulk data travels as transferred
// `ArrayBuffer`s. Meshes, fields and sections are named by client ids, which
// the main side allocates synchronously; the engine maps them to its handles.
import type { Bounds, Placement, PlacementInput, Vec3 } from "../api.js";
import type { Range } from "../changes.js";
import type { DelaunayFlipOptions, DenoiseOptions } from "../denoise.js";
import type { ExtrudeBaseOptions, ExtrudeFacesOptions } from "../extrude.js";
import type { CheckedHeightfield, CheckedHeightfieldPlacement, HeightMap, HeightMapFrame } from "../height-map.js";
import type { EntryEvent, PermanentStep } from "../history.js";
import type { EncodedPrimitive, PrimitiveMesh } from "../primitives.js";
import type { LatticeOptions, LatticePlan, LatticePreview } from "../lattice.js";
import type { WrapOptions, WrapPlan } from "../wrap.js";
import type {
  NormalizedBooleanOptions,
  NormalizedDyntopoOptions,
  NormalizedFillHolesContinuityOptions,
  NormalizedPartialBridgeOptions,
} from "../options.js";
import type {
  AddMeshOptions,
  AnalyzeOptions,
  AutoRepairRequest,
  ColorRule,
  CsgNode,
  DeviationOptions,
  DeviationStats,
  DistanceFieldDesc,
  EditOp,
  GeodesicOptions,
  LandmarkPair,
  MeasureResult,
  OverhangOptions,
  OverhangReport,
  QualityMetric,
  QualityReport,
  RaycastOptions,
  RegistrationOptions,
  RepairOp,
  SculptBrushOp,
  SectionPlane,
  SectionResult,
  SurfacePathOptions,
  SurfacePathPoint,
  SymmetryPlaneReport,
} from "../scene.js";
import type {
  AdjacencyKind,
  ArapOptions,
  CollisionRule,
  CollisionStepReport,
  ContourSlice,
  DrainHoleOptions,
  DrainHoleReport,
  FaceEditReport,
  FaceSelectionNormalCone,
  FfdBasisInput,
  FfdLatticeData,
  FfdOptions,
  FitPrimitiveOptions,
  FittedPrimitive,
  FittedPrimitiveReport,
  FreeformReport,
  HollowOptions,
  HollowReport,
  KelvinletOptions,
  PlaceMeshOptions,
  PlaceMeshReport,
  ScreenSelectionShape,
  ScreenSelectOptions,
  SplitFacesReport,
  SurfaceReconstructOptions,
  XpbdOptions,
} from "../wave6.js";

export type SplitFacesReportWire = Omit<SplitFacesReport, "detached"> & { detached: ClientId };
export type DrainHoleReportWire = Omit<DrainHoleReport, "plugs"> & { plugs: ClientId[] };
export type PlaceMeshReportWire = Omit<PlaceMeshReport, "added"> & { added: ClientId | null };

/** A mesh, field or section id allocated on the main side. Unique per kind. */
export type ClientId = number;

/** A {@link PermanentStep} naming its meshes by client id. */
export type PermanentStepWire = Omit<PermanentStep, "meshes" | "gone"> & { meshes: ClientId[]; gone: ClientId[] };

/** A {@link ColorRule} naming its field by client id. */
export type ColorRuleWire = Omit<ColorRule, "field"> & { field: ClientId };

/** A {@link DistanceFieldDesc} naming its meshes by client id, its targets as a list. */
export type FieldDescWire = Omit<DistanceFieldDesc, "on" | "to"> & { on: ClientId; to: ClientId[] };

/** Kind of field carried by a `"field"` request. Omitted defaults to `"distance"`. */
export type FieldKindWire = "distance" | "thickness" | "curvature";

/** A wall-thickness field description naming its mesh by client id. */
export type ThicknessFieldDescWire = { name: string; on: ClientId; maxDistance?: number };

/** A curvature field description naming its mesh by client id. */
export type CurvatureFieldDescWire = { name: string; on: ClientId };

/**
 * A section description by client ids. For `op: "add"`, `plane` and `meshes`
 * are required; for `op: "set"`, each field present is applied (plane, then
 * meshes, then fill).
 */
export interface SectionDescWire {
  plane?: SectionPlane;
  meshes?: ClientId[];
  fill?: boolean;
}

/** A {@link SectionResult}; its typed arrays are transferred. */
export type SectionResultWire = SectionResult;

/**
 * A request. `rev` is the main side's revision, increasing per request.
 * `key` names the state the request targets (see {@link keyOf} for the
 * defaults); requests whose kind is "last wins" ({@link isLastWins}) are
 * dropped when a later queued request with the same key supersedes them.
 */
export type Request =
  | {
      kind: "addMesh";
      rev: number;
      id: ClientId;
      /** `Float64Array` bytes when `f64`, else `Float32Array` bytes: world positions. */
      positions: ArrayBuffer;
      f64: boolean;
      /** `Uint32Array` bytes. */
      indices: ArrayBuffer;
      /** `Float32Array` bytes of the UVs, for a mesh with them. */
      uvs?: ArrayBuffer;
      /** `mode` and `uvs` are ignored: the Worker scene is always `"eager"`, and `uvs` above is what crosses. */
      options: AddMeshOptions;
      /**
       * Add in place, in the batch's own result (a restart's replay), never
       * in the background: by default a large mesh is built in the
       * background and lands with a later result or `update` message. An
       * `undoable` add is always in place, so that it lands in its step.
       */
      inline?: boolean;
      key?: string;
    }
  | {
      kind: "removeMesh";
      rev: number;
      id: ClientId;
      /** Remove it as an undo step (see `RemoveMeshOptions`). */
      undoable?: boolean;
      key?: string;
    }
  | { kind: "compact"; rev: number; id: ClientId; key?: string }
  | {
      kind: "setPlacement";
      rev: number;
      id: ClientId;
      rotation: number[];
      translation: number[];
      /** Per-axis scale, 3 numbers; `[1, 1, 1]` when omitted. */
      scale?: number[];
      key: string;
    }
  | {
      kind: "drag";
      rev: number;
      id: ClientId;
      phase: "begin" | "move" | "end" | "cancel";
      /** For `move`, and optionally `end` (a last move before ending). */
      rotation?: number[];
      translation?: number[];
      /** The move's per-axis scale, 3 numbers; `[1, 1, 1]` when omitted. */
      scale?: number[];
      key: string;
    }
  | {
      kind: "edit" | "repair";
      rev: number;
      id: ClientId;
      /** `EditOp[]` for `edit`; `RepairOp`, `RepairOp[]` or `AutoRepairRequest` for `repair`. */
      payload: unknown;
      /** When set, the result (an `EditResult` or the repair report(s)) is replied under it. */
      qid?: number;
      key?: string;
    }
  | {
      kind: "join";
      rev: number;
      target: ClientId;
      source: ClientId;
      /** `JoinOptions`. */
      payload: unknown;
      /** When set, the `JoinReport` is replied under it. */
      qid?: number;
      key?: string;
    }
  | {
      kind: "register";
      rev: number;
      moving: ClientId;
      fixed: ClientId;
      /** `RegisterOptions`. */
      payload: unknown;
      /** The `RegisterResult` is replied under it. */
      qid: number;
      key?: string;
    }
  | { kind: "undo" | "redo"; rev: number; key?: string }
  /** Drops every undo and redo step (the end of a `restart()` replay). */
  | { kind: "clearHistory"; rev: number; key?: string }
  /**
   * `Scene.recordEntry`: the main side keeps the entry under `id`, and hears
   * what becomes of it through `Result.entries`.
   */
  | { kind: "entry"; rev: number; id: number; bytes: number; coalesce?: string }
  /** `Scene.setHistoryBudget`, with a checked budget. */
  | { kind: "historyBudget"; rev: number; bytes: number; key?: string }
  /** Opens, closes, or cancels a history step matching `Scene.beginStep`/`endStep`/`cancelStep`. */
  | { kind: "step"; rev: number; phase: "begin" | "end" | "cancel" }
  | {
      kind: "boolean";
      rev: number;
      target: ClientId;
      source: ClientId;
      payload: NormalizedBooleanOptions;
      qid: number;
      key?: string;
    }
  | {
      kind: "booleanBatch";
      rev: number;
      meshes: ClientId[];
      tree: CsgNode;
      options: NormalizedBooleanOptions;
      addedId: ClientId;
      qid: number;
      key?: string;
    }
  | {
      kind: "cutByPlane";
      rev: number;
      id: ClientId;
      addedId: ClientId;
      plane: SectionPlane;
      cap: boolean;
      qid: number;
      key?: string;
    }
  | {
      kind: "trimByCurve";
      rev: number;
      id: ClientId;
      payload: { points: Vec3[]; closed: boolean; deleteInside: boolean; snapTolerance?: number };
      qid: number;
      key?: string;
    }
  | {
      kind: "fillHoleContinuity";
      rev: number;
      id: ClientId;
      loopIndex: number;
      options: NormalizedFillHolesContinuityOptions;
      qid: number;
      key?: string;
    }
  | {
      kind: "fillAllHolesContinuity";
      rev: number;
      id: ClientId;
      options: NormalizedFillHolesContinuityOptions;
      qid: number;
      key?: string;
    }
  | {
      kind: "bridgePartialArcs";
      rev: number;
      id: ClientId;
      loopA: number[];
      loopB: number[];
      options: NormalizedPartialBridgeOptions;
      qid: number;
      key?: string;
    }
  | {
      kind: "applyDyntopo";
      rev: number;
      id: ClientId;
      center: Vec3;
      radius: number;
      options: NormalizedDyntopoOptions;
      pinned: number[];
      qid: number;
      key?: string;
    }
  | {
      kind: "dyntopoDab";
      rev: number;
      id: ClientId;
      dab: SculptBrushOp;
      options: NormalizedDyntopoOptions;
      qid: number;
      key?: string;
    }
  | {
      kind: "alignByLandmarks";
      rev: number;
      moving: ClientId;
      fixed: ClientId;
      pairs: LandmarkPair[];
      allowScaling: boolean;
      qid: number;
      key?: string;
    }
  | {
      kind: "registerMultistage";
      rev: number;
      moving: ClientId;
      fixed: ClientId;
      payload: RegistrationOptions;
      qid: number;
      key?: string;
    }
  | { kind: "coloring"; rev: number; id: ClientId; rule: ColorRuleWire | null; key: string }
  /**
   * Turns on the mirror of the colours' values (`views(mesh).values()`):
   * until it, results carry no value bytes. The next result then carries every
   * coloured mesh's colours and values whole.
   */
  | { kind: "values"; rev: number }
  /**
   * A field `add` may carry the key of the display it is built for (such as
   * `display:<meshId>`). When the request with that key it feeds (the next
   * queued last-wins one) is superseded before the build starts, the build is
   * abandoned: no status is reported, and the field is built when a later
   * request first needs it (a colouring, `fetchFieldValues`, `fieldStatus`).
   */
  | {
      kind: "field";
      rev: number;
      field: ClientId;
      op: "add" | "remove";
      fieldKind?: FieldKindWire;
      desc?: FieldDescWire | ThicknessFieldDescWire | CurvatureFieldDescWire;
      key?: string;
    }
  | {
      kind: "section";
      rev: number;
      section: ClientId;
      op: "add" | "set" | "remove";
      desc?: SectionDescWire;
      key?: string;
    }
  /** `Scene.setFieldInteraction`. */
  | { kind: "fieldInteraction"; rev: number; points: number | null }
  | { kind: "deleteSelectedFaces"; rev: number; id: ClientId; selectedTris: Uint32Array; qid: number }
  /** `Scene.extrudeFaces`; replies with its result. */
  | { kind: "extrudeFaces"; rev: number; id: ClientId; triangles: Uint32Array; options: ExtrudeFacesOptions; qid: number }
  /** `Scene.extrudeBase`; replies with its result. */
  | { kind: "extrudeBase"; rev: number; id: ClientId; options: ExtrudeBaseOptions; qid: number }
  | { kind: "extractSelectedFaces"; rev: number; id: ClientId; addedId: ClientId; selectedTris: Uint32Array; normals: boolean; qid: number }
  | { kind: "splitSelectedFaces"; rev: number; id: ClientId; addedId: ClientId; selectedTris: Uint32Array; normals: boolean; qid: number }
  | { kind: "applyFfd"; rev: number; id: ClientId; options: FfdOptions; qid: number }
  | { kind: "applyArap"; rev: number; id: ClientId; options: ArapOptions; qid: number }
  | { kind: "applyKelvinlet"; rev: number; id: ClientId; options: KelvinletOptions; qid: number }
  | { kind: "applyXpbd"; rev: number; id: ClientId; options: XpbdOptions; qid: number }
  | { kind: "setDefaultCollisionRule"; rev: number; rule: CollisionRule }
  | { kind: "setCollisionRule"; rev: number; a: ClientId; b: ClientId; rule: CollisionRule }
  | { kind: "clearCollisionRule"; rev: number; a: ClientId; b: ClientId }
  | { kind: "moveWithCollision"; rev: number; id: ClientId; placement: PlacementInput; isRelease: boolean; qid: number }
  | { kind: "commitCollisionInteraction"; rev: number; id: ClientId; qid: number }
  | { kind: "alignToFittedPrimitive"; rev: number; id: ClientId; primitive: FittedPrimitive; targetAxis: Vec3; targetOrigin: Vec3; qid: number }
  /** `Scene.reconstructPointCloud` of a cloud's buffer, around its `origin` if it has one. */
  | {
      kind: "reconstructPointCloud";
      rev: number;
      addedId: ClientId;
      cloud: Float32Array;
      origin?: Vec3;
      options: SurfaceReconstructOptions;
      qid: number;
    }
  /** `Scene.addHeightfield` of heights that are transferred; replies with the relief's counts. */
  | { kind: "addHeightfield"; rev: number; addedId: ClientId; field: CheckedHeightfield; placement: CheckedHeightfieldPlacement; qid: number }
  /** `Scene.convexHull`; replies with the hull's counts. */
  | { kind: "convexHull"; rev: number; addedId: ClientId; meshes: ClientId[]; normals: boolean; qid: number }
  /** `Scene.convexHullOfPoints` on flat world positions; replies with the hull's counts. */
  | { kind: "convexHullPoints"; rev: number; addedId: ClientId; points: Float64Array; normals: boolean; qid: number }
  /** `Scene.wrap`; replies with the wrap's counts and grid. */
  | { kind: "wrap"; rev: number; addedId: ClientId; meshes: ClientId[]; options: WrapOptions; qid: number }
  | { kind: "hollowMesh"; rev: number; id: ClientId; options: HollowOptions; qid: number }
  /** `Scene.latticeFill`; replies with its report. */
  | { kind: "latticeFill"; rev: number; id: ClientId; options: LatticeOptions; qid: number }
  /** `Scene.denoise`; replies with its report. */
  | { kind: "denoise"; rev: number; id: ClientId; options: DenoiseOptions; qid: number }
  /** `Scene.delaunayFlips`; replies with its report. */
  | { kind: "delaunayFlips"; rev: number; id: ClientId; options: DelaunayFlipOptions; qid: number }
  | { kind: "punchDrainHole"; rev: number; id: ClientId; plugId?: ClientId; options: DrainHoleOptions; qid: number }
  | { kind: "placeMesh"; rev: number; target: ClientId; stamp: ClientId; addedId?: ClientId; options: PlaceMeshOptions; qid: number }
  | { kind: "query"; rev: number; qid: number; name: string; args: unknown }
  /**
   * Drops the query `qid` when it has not started, or at its next step when
   * it runs in steps (`geodesicDistances`, `shortestSurfacePath`): its reply
   * is then a `CANCELLED` error. Anything else is left alone.
   */
  | { kind: "cancel"; rev: number; qid: number }
  | { kind: "fetchFieldValues"; rev: number; qid: number; field: ClientId };

/** The queries of `{ kind: "query" }`: their `args` and reply `value`, by name. */
export interface QueryMap {
  raycast: {
    args: { origin: Vec3; direction: Vec3; options?: Omit<RaycastOptions, "meshes"> & { meshes?: ClientId[] } };
    value: { mesh: ClientId; triangle: number; point: Vec3; distance: number; barycentric: Vec3 } | null;
  };
  closestPoint: {
    args: { point: Vec3; options?: { maxDistance?: number; mesh?: ClientId } };
    value: { mesh: ClientId; triangle: number; point: Vec3; distance: number } | null;
  };
  meshDistance: {
    args: { a: ClientId; b: ClientId; options?: { maxDistance?: number } };
    value: { distance: number; a: Vec3; b: Vec3; triangleA: number; triangleB: number } | null;
  };
  intersects: { args: { a: ClientId; b: ClientId }; value: boolean };
  selfIntersectingTriangles: { args: { mesh: ClientId }; value: Uint32Array };
  findContacts: {
    args: { margin?: number; pairs?: [ClientId, ClientId][] };
    value: {
      a: ClientId;
      b: ClientId;
      intersecting: boolean;
      distance: number;
      trianglesA: Uint32Array;
      trianglesB: Uint32Array;
    }[];
  };
  analyze: { args: { mesh: ClientId; options?: AnalyzeOptions }; value: unknown };
  measure: { args: { mesh: ClientId }; value: MeasureResult };
  verticesInSphere: { args: { mesh: ClientId; center: Vec3; radius: number }; value: Uint32Array };
  fieldStatus: { args: { field: ClientId }; value: unknown };
  fieldNearest: { args: { field: ClientId }; value: unknown };
  fieldTargetStatus: { args: { field: ClientId }; value: unknown };
  sectionGap: {
    args: { section: ClientId; a: ClientId; b: ClientId };
    value: { distance: number; a: Vec3; b: Vec3 } | null;
  };
  overhangs: { args: { mesh: ClientId; options?: OverhangOptions }; value: OverhangReport };
  triangleQuality: { args: { mesh: ClientId; metric: QualityMetric; sliverThreshold: number }; value: QualityReport };
  meshDeviation: { args: { source: ClientId; target: ClientId; options?: DeviationOptions }; value: DeviationStats };
  geodesicDistances: { args: { mesh: ClientId; sources: number[]; options?: GeodesicOptions }; value: Float32Array };
  releaseGeodesics: { args: Record<string, never>; value: null };
  shortestSurfacePath: {
    args: { mesh: ClientId; sources: number[]; targetVertex: number; options?: SurfacePathOptions };
    value: SurfacePathPoint[];
  };
  detectSymmetryPlane: { args: { mesh: ClientId }; value: SymmetryPlaneReport };
  selectFacesScreen: { args: { mesh: ClientId; shape: ScreenSelectionShape; options: ScreenSelectOptions }; value: Uint32Array };
  selectFacesInSphere: { args: { mesh: ClientId; center: Vec3; radius: number; normalCone?: FaceSelectionNormalCone }; value: Uint32Array };
  selectByCreaseAngle: { args: { mesh: ClientId; seedTri: number; maxDihedralRad: number }; value: Uint32Array };
  selectConnectedShell: { args: { mesh: ClientId; seedTri: number }; value: Uint32Array };
  selectSmallFaceIslands: { args: { mesh: ClientId; maxFaceCount: number; maxArea?: number }; value: Uint32Array };
  growFaceSelection: { args: { mesh: ClientId; selectedTris: Uint32Array; rings: number; adjacency: AdjacencyKind }; value: Uint32Array };
  shrinkFaceSelection: { args: { mesh: ClientId; selectedTris: Uint32Array; rings: number; adjacency: AdjacencyKind }; value: Uint32Array };
  fillSelectionHoles: { args: { mesh: ClientId; selectedTris: Uint32Array; maxHoleTris: number }; value: Uint32Array };
  smoothSelectionBoundary: { args: { mesh: ClientId; selectedTris: Uint32Array; iterations: number }; value: Uint32Array };
  faceSelectionToVertexMask: { args: { mesh: ClientId; selectedTris: Uint32Array }; value: Float32Array };
  vertexMaskToFaceSelection: { args: { mesh: ClientId; mask: Float32Array; threshold: number; requireAllVertices: boolean }; value: Uint32Array };
  buildFfdLattice: { args: { mesh: ClientId; dims: [number, number, number]; basis: FfdBasisInput; padding: number }; value: FfdLatticeData };
  fitPrimitive: { args: { mesh: ClientId; options: FitPrimitiveOptions }; value: FittedPrimitiveReport };
  sliceContours: { args: { mesh: ClientId; origin: Vec3; normal: Vec3 }; value: ContourSlice };
  sliceContourStack: { args: { mesh: ClientId; origin: Vec3; normal: Vec3; spacing: number; count: number }; value: ContourSlice[] };
  wrapPlan: { args: { meshes: ClientId[]; options: WrapOptions }; value: WrapPlan };
  /** `Scene.heightMapFrame`, with encoded options. */
  heightMapFrame: { args: { meshes: ClientId[]; options: number[] }; value: HeightMapFrame };
  /** `Scene.heightMap`, with an encoded frame or the options to fit one; its heights are transferred. */
  heightMap: {
    args: { meshes: ClientId[]; frame?: number[]; options?: number[]; rows?: [number, number] };
    value: HeightMap;
  };
  /** A relief, generated in the Worker (no scene state); its buffers are transferred. */
  generateHeightfield: { args: CheckedHeightfield; value: PrimitiveMesh };
  removalBytes: { args: { mesh: ClientId }; value: number };
  latticePlan: { args: { mesh: ClientId; options: LatticeOptions }; value: LatticePlan };
  /** `Scene.latticePreview`; its buffers are transferred. */
  latticePreview: { args: { mesh: ClientId; options: LatticeOptions }; value: LatticePreview };
  /** A primitive shape, generated in the Worker (no scene state); its buffers are transferred. */
  generatePrimitive: { args: EncodedPrimitive; value: PrimitiveMesh };
  /** Test-only (an engine run with `debug`): copies of a mesh's buffers. */
  debugDump: {
    args: { mesh: ClientId };
    value: {
      positions: Float32Array;
      normals: Float32Array | null;
      colors: Uint8Array | null;
      values: Float32Array | null;
      uvs: Float32Array | null;
      indices: Uint32Array;
      placement: { rotation: number[]; translation: Vec3; scale: Vec3 };
      matrix4: number[];
    };
  };
}

/** `EditOp[]`, the `payload` of an `edit` request. */
export type EditPayload = EditOp[];
/** The `payload` of a `repair` request. */
export type RepairPayload = RepairOp | RepairOp[] | AutoRepairRequest;

/**
 * One mesh's change record (a `MeshChange` of the engine's scene) with
 * client ids and the bytes of its dirty ranges.
 *
 * `bytes` holds, per buffer, every dirty range's elements concatenated in
 * range order (positions and normals: 3 `f32` per vertex slot; colours: 4
 * bytes per vertex slot; values: 1 `f32` per vertex slot, over the colours'
 * ranges, once a `values` request turned them on; UVs: 2 `f32` per vertex slot; indices: 3 `u32` per triangle slot), or the whole buffer when the
 * ranges are `"all"`. `null` for a buffer that is off (normals, colours and
 * values), and for every buffer of a removed mesh; UVs are absent when off.
 * `uvs` is present only for a mesh that has UVs or just lost them.
 */
export interface MeshChangeWire {
  id: ClientId;
  added: boolean;
  removed: boolean;
  /** Only on a removal: undo or redo can bring the mesh back (see `MeshChange`). */
  restorable?: true;
  placementChanged: boolean;
  capacityChanged: boolean;
  positions: Range[] | "all";
  normals: Range[] | "all";
  colors: Range[] | "all";
  indices: Range[] | "all";
  uvs?: Range[] | "all";
  fields: ClientId[];
  sections: ClientId[];
  /** Slot counts after the change; 0 for a removed mesh. */
  vertexSlots: number;
  triangleSlots: number;
  /** World origin when `added` is true (so Worker-created meshes mirror `origin()`). */
  origin?: Vec3;
  /** Local-render bounds after a geometry change; omitted when geometry is unchanged. */
  bounds?: Bounds | null;
  bytes: {
    positions: ArrayBuffer | null;
    normals: ArrayBuffer | null;
    colors: ArrayBuffer | null;
    values: ArrayBuffer | null;
    indices: ArrayBuffer | null;
    uvs?: ArrayBuffer;
  };
}

/** An error crossing the boundary: a `FastMeshError` code and message. */
export interface ErrorWire {
  code: string;
  message: string;
}

/**
 * What the engine posts after each processed batch: one per batch received,
 * in order (a batch whose requests were all dropped still gets one).
 */
export interface Result {
  /** The highest revision of the batch processed (or dropped as superseded or abandoned). */
  rev: number;
  /** Change records, ranges applied in order; never drop them. */
  changes: MeshChangeWire[];
  /** Placement and `matrix4` (column-major) of every mesh added or moved. */
  placements: { id: ClientId; rotation: number[]; translation: number[]; scale: number[]; matrix4: number[]; authoritative?: boolean }[];
  /**
   * Every changed section entry. `result` is `null` once the entry is gone:
   * the section was removed, no longer cuts the mesh, or the mesh was
   * removed (one entry per section that cut it).
   */
  sections: { section: ClientId; mesh: ClientId; result: SectionResultWire | null }[];
  history: { canUndo: boolean; canRedo: boolean; undoCount?: number; redoCount?: number };
  /** The bytes the history holds. Omitted by poisoned results. */
  historyBytes?: number;
  /**
   * Outermost `step` `phase: "end"` RPCs that closed in this batch, in order,
   * with whether the scene committed changes (`true`) or dropped an empty step
   * (`false`). Omitted when none closed.
   */
  stepsEnded?: { rev: number; committed: boolean }[];
  /**
   * What happened to the application's entries in this batch, in order: each
   * was undone, redone or dropped, by the request of revision `rev`. Omitted
   * when there is none.
   */
  entries?: { id: number; what: EntryEvent; rev: number }[];
  /**
   * The steps of this batch the history could not keep (`Scene.onPermanent`),
   * in order. Omitted when there is none.
   */
  permanent?: PermanentStepWire[];
  /**
   * Where each mesh that an undoable add or removal, or its undo or redo,
   * moved in this batch now is: in the scene (`"live"`), out of it but kept
   * by the history (`"parked"`), or out of it for good (`"gone"`: the history
   * dropped a parked mesh). Omitted when there is none.
   */
  presence?: { id: ClientId; state: "live" | "parked" | "gone" }[];
  /**
   * The fields that lost targets to such a move, with the targets left, or
   * `null` for a field that went (it was measured to nothing else, or on a
   * mesh now gone for good). Omitted when there is none.
   */
  fieldTargets?: { field: ClientId; to: ClientId[] | null }[];
  /** The sections that lost meshes to such a move, with the meshes left. Omitted when there is none. */
  sectionMeshes?: { section: ClientId; meshes: ClientId[] }[];
  /**
   * The outcome of every keyed request run in this batch, in order (a
   * request dropped as superseded, or an abandoned field build, has none).
   */
  status: { key: string; rev: number; status: "ready" | "error"; error?: ErrorWire }[];
  replies: { qid: number; ok: boolean; value?: unknown; error?: ErrorWire }[];
  /**
   * The colouring requests applied in this batch (mesh, revision), in order:
   * the colours and values in `changes` are made by these rules. A rejected
   * or superseded colouring has none. (Their `display:` statuses may come
   * later, with the batch that completes the fields.)
   */
  colorings: { id: ClientId; rev: number }[];
  /**
   * The engine stopped: the WebAssembly instance trapped, or packing the
   * result failed. The whole batch failed: its changes are lost, and every
   * status and reply in this result is an `INSTANCE_POISONED` error (the
   * message names the cause). Later batches fail the same way without
   * running. Recreate the Worker.
   */
  poisoned?: boolean;
}

/**
 * The first message to a Worker, before any batch: how to start the engine.
 * `threads` is the pool size asked for (`undefined`: the Worker's default,
 * see `defaultThreads`); `debug` asks for the development warnings.
 * `crashChannel` (threaded engines only) names the `BroadcastChannel` the
 * pool's threads report a crash on: the engine Worker is then blocked and
 * cannot, so the scene listens there itself (see {@link PoolCrash}).
 */
export interface InitMessage {
  kind: "init";
  threads?: number;
  debug: boolean;
  crashChannel?: string;
  /** `WorkerSceneOptions.backgroundAddTriangles`, when set. */
  backgroundAddTriangles?: number;
  /** The history budget, when it is not the default. */
  historyBudget?: number;
}

/**
 * What a pool thread posts on the init message's `crashChannel` when it
 * panics or traps (`detail`: the panic message, or the error). The thread
 * is gone and the engine Worker waits on it forever: the scene poisons.
 */
export interface PoolCrash {
  kind: "poolCrash";
  detail: string;
}

/** Whether a message to a Worker is its {@link InitMessage} (else a batch). */
export function isInit(data: unknown): data is InitMessage {
  return !Array.isArray(data) && (data as { kind?: unknown } | null)?.kind === "init";
}

/**
 * What a Worker posts: a {@link Result} per batch, after `{ kind: "ready" }`
 * once the engine runs, or `{ kind: "fatal" }` when it could not start. The
 * ready message reports the threads the engine computes with (1 when
 * single-threaded) and, in development, why it is single-threaded when more
 * were asked for (`warning`, for the main side to log once per scene).
 * `probeFailed` says this browser cannot run the threaded engine at all: the
 * scene then asks its later Workers, and the page's later scenes, for one
 * thread.
 * `{ kind: "fallback" }` replaces the ready message when the threaded pool
 * did not start: the Worker gives back the batches it received (later ones
 * follow, one message each) and expects to be replaced by a single-threaded
 * Worker, which gets them. `{ kind: "update" }` carries a result that
 * belongs to no batch: a mesh added in the background landed while the
 * Worker was idle (its frame, and the add's status); its `rev` is that of
 * the last batch result.
 */
export type WorkerMessage =
  | Result
  | { kind: "update"; result: Result }
  | { kind: "ready"; threads?: number; warning?: string; probeFailed?: true }
  | { kind: "fallback"; batches: Request[][]; warning?: string }
  | { kind: "fatal"; error: ErrorWire };

/**
 * The key of a request: its own `key`, or a default naming what it targets
 * (`mesh:<id>` for add and remove, `edit:<id>` for edits, repairs,
 * compaction and joins (the join's target), `field:<id>`,
 * `section:<id>` for section add and remove, `section:<id>:<aspects>` for
 * a section `set`, such as `section:3:plane` or `section:3:plane+fill`,
 * `history`). Queries have none.
 */
export function keyOf(req: Request): string | undefined {
  if ("key" in req && req.key !== undefined) {
    return req.key;
  }
  switch (req.kind) {
    case "addMesh":
    case "removeMesh":
      return `mesh:${req.id}`;
    case "compact":
    case "edit":
    case "repair":
    case "cutByPlane":
    case "trimByCurve":
    case "fillHoleContinuity":
    case "fillAllHolesContinuity":
    case "bridgePartialArcs":
    case "applyDyntopo":
    case "dyntopoDab":
    case "deleteSelectedFaces":
    case "extrudeFaces":
    case "extrudeBase":
    case "splitSelectedFaces":
    case "applyFfd":
    case "applyArap":
    case "applyKelvinlet":
    case "applyXpbd":
    case "hollowMesh":
    case "latticeFill":
    case "denoise":
    case "delaunayFlips":
    case "punchDrainHole":
      return `edit:${req.id}`;
    case "join":
    case "boolean":
      return `edit:${req.target}`;
    case "booleanBatch":
    case "extractSelectedFaces":
    case "reconstructPointCloud":
    case "addHeightfield":
    case "convexHull":
    case "convexHullPoints":
    case "wrap":
      return `mesh:${req.addedId}`;
    case "placeMesh":
      return req.addedId !== undefined ? `mesh:${req.addedId}` : `edit:${req.target}`;
    case "alignToFittedPrimitive":
    case "moveWithCollision":
    case "commitCollisionInteraction":
      return `placement:${req.id}`;
    case "alignByLandmarks":
    case "registerMultistage":
      return `placement:${req.moving}`;
    case "undo":
    case "redo":
    case "clearHistory":
    case "historyBudget":
      return "history";
    case "field":
      return `field:${req.field}`;
    case "section":
      return req.op === "set"
        ? `section:${req.section}:${sectionAspects(req.desc).join("+") || "none"}`
        : `section:${req.section}`;
    default:
      return undefined;
  }
}

/** The aspects a section `set` changes, in application order. */
export function sectionAspects(desc: SectionDescWire | undefined): ("plane" | "meshes" | "fill")[] {
  return (["plane", "meshes", "fill"] as const).filter((a) => desc?.[a] !== undefined);
}

/**
 * Whether only the latest of consecutive same-key requests of this kind
 * matters: colouring, section plane/meshes/fill changes and drag moves. The
 * engine drops such a request only when the next queued request with the
 * same key is of the same kind, for the same target, and (for a section
 * `set`) changes every aspect the earlier one changed; so a reused key never
 * drops another target's or another aspect's change.
 */
export function isLastWins(req: Request): boolean {
  return (
    req.kind === "coloring" ||
    (req.kind === "section" && req.op === "set") ||
    (req.kind === "drag" && req.phase === "move")
  );
}

/**
 * Whether `later` makes the last-wins request `earlier` redundant: same kind,
 * same target (mesh or section) and, for a section `set`, every aspect of
 * `earlier` changed again. Keys are not compared here.
 */
export function supersedes(later: Request, earlier: Request): boolean {
  if (!isLastWins(earlier) || !isLastWins(later) || later.kind !== earlier.kind) {
    return false;
  }
  switch (earlier.kind) {
    case "coloring":
    case "drag":
      return (later as typeof earlier).id === earlier.id;
    case "section": {
      const l = later as typeof earlier;
      if (l.section !== earlier.section) {
        return false;
      }
      const changed = sectionAspects(l.desc);
      return sectionAspects(earlier.desc).every((a) => changed.includes(a));
    }
    default:
      return false;
  }
}
