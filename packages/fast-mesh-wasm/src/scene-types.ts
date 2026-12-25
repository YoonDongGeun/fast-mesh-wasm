// Public TypeScript types and interfaces for `Scene` (editable meshes,
// placements, queries, distance fields, sections, edit/repair/sculpt ops,
// analysis, booleans, geodesics, and reports). Pure types — zero runtime code.
import type { Bounds, Indices, Placement, PlacementInput, Positions64, UpdateMode, Vec3 } from "./api.js";
import type { Range } from "./changes.js";
import type { FieldHandle, MeshHandle, SectionHandle } from "./handles.js";
import type { PermanentListener } from "./history.js";
import type { Scene } from "./scene.js";
import type {
  AdjacencyKind,
  ArapOptions,
  CollisionRule,
  CollisionRuleInput,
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
  PackedPointCloud,
  PlaceMeshOptions,
  PlaceMeshReport,
  ScreenSelectionShape,
  ScreenSelectOptions,
  SplitFacesReport,
  SurfaceReconstructOptions,
  XpbdOptions,
} from "./wave6.js";

/**
 * What changed in one mesh since the previous {@link Scene.takeChanges}.
 * Range lists are ascending; `"all"` means re-upload the whole buffer.
 */
export interface MeshChange {
  mesh: MeshHandle;
  /**
   * The mesh was added, or is back (an undone removal, a redone add); every
   * buffer is `"all"`. A mesh that is back has the handle it had.
   */
  added: boolean;
  /**
   * The mesh was removed (by a call, by the undo of its add or by the redo
   * of its removal); drop its GPU buffers. Nothing else is set but
   * {@link MeshChange.restorable}.
   */
  removed: boolean;
  /**
   * Only on a removal: undo or redo can bring the mesh back, as `added` with
   * the same handle (see {@link Scene.isRestorable}). Keep what shows it.
   */
  restorable?: true;
  /** Its placement changed: read {@link Scene.matrix4} again. */
  placementChanged: boolean;
  /**
   * Its vertex or triangle slot count changed: recreate its GPU buffers. Every
   * buffer is then `"all"`, so upload each one whole.
   */
  capacityChanged: boolean;
  /** Vertex slots. */
  positions: Range[] | "all";
  /** Vertex slots. */
  normals: Range[] | "all";
  /** Vertex slots. */
  colors: Range[] | "all";
  /** Triangle slots. */
  indices: Range[] | "all";
  /**
   * Vertex slots. Only on a record of a mesh that has UVs or just lost them:
   * `"all"` with `views(mesh).uvs()` reading `null` means an operation dropped
   * them, and `"all"` after `undo` that they came back.
   */
  uvs?: Range[] | "all";
  fieldsChanged: FieldHandle[];
  sectionsChanged: SectionHandle[];
}

/**
 * A drag of one mesh: every {@link DragSession.move} until
 * {@link DragSession.end} is one undo step.
 *
 * The drag is over once it is ended or cancelled, and also when its step goes
 * away without it: an `undo()`, `redo()`, `clearHistory()` or `removeMesh()` of
 * the dragged mesh ends it first, and a `cancelStep()` (or an `endStep()` that closes the drag's step) abandons it.
 * An `endStep()` lands a pending coalesced pose in the closing step first; a
 * `cancelStep()` drops it with the step.
 */
export interface DragSession {
  /**
   * Sets the mesh's placement. Throws `INVALID_ARGUMENT` once the drag is over.
   *
   * Each move recomputes the eager fields that depend on the mesh, so
   * coalesce pointer events to one move per animation frame (keep the latest
   * pose and apply it before {@link Scene.commitFrame}), or start the drag
   * with {@link DragOptions.coalesce}.
   */
  move(placement: PlacementInput): void;
  /**
   * False once the drag is over: ended, cancelled, or ended or abandoned by
   * the scene (`undo()`, `redo()`, `clearHistory()`, `endStep()`,
   * `cancelStep()`, `removeMesh()` of the dragged mesh).
   */
  readonly active: boolean;
  /**
   * Finishes the drag, recording it as one undo step (closing any step levels
   * opened inside it too). A no-op once it is over.
   */
  end(): void;
  /**
   * Puts the placement back to where the drag started and records nothing. A
   * no-op once it is over.
   *
   * When no step was open at `drag()`, this reverts the drag's whole step, so
   * edits made during the drag (including in steps opened inside it) are
   * reverted too. Inside a caller's step, it restores the placement and closes
   * the drag's levels, leaving the caller's step open.
   */
  cancel(): void;
}

/** Options of {@link Scene.drag}. */
export interface DragOptions {
  /**
   * Coalesce moves: each {@link DragSession.move} only remembers its pose,
   * and the latest one is applied once at the next {@link Scene.commitFrame}
   * (or {@link DragSession.end}). For pointer events at 120–250 Hz: without
   * it, every move recomputes the eager fields. Until the frame,
   * {@link Scene.placement} and {@link Scene.matrix4} show the last applied
   * pose. `WorkerScene` drags always coalesce. Defaults to `false`.
   */
  coalesce?: boolean;
}

/** Options of {@link Scene.addMesh}. */
export interface AddMeshOptions {
  /**
   * The point subtracted from every position before it is stored as `f32`.
   * Defaults to the bounding-box centre, which keeps local coordinates small.
   */
  origin?: Readonly<Vec3>;
  /** Defaults to `"eager"`. */
  mode?: UpdateMode;
  /** Keep vertex normals up to date. Defaults to `true`. */
  normals?: boolean;
  /**
   * Texture coordinates: 2 finite values per vertex, stored as `f32` and read
   * back with `views(mesh).uvs()`. Without them the mesh has no UV channel and
   * pays nothing. Every operation keeps them aligned or drops them, undoably;
   * see `docs/uv-channel.md`. Weld keeps seams apart.
   */
  uvs?: Float32Array | readonly number[];
  /**
   * Record the add in the history, in the open step or as a step of its own:
   * undo removes the mesh, redo brings it back with the same handle. Defaults
   * to `false` (the add is permanent).
   */
  undoable?: boolean;
}

/** Options of {@link Scene.removeMesh}. */
export interface RemoveMeshOptions {
  /**
   * Remove the mesh as an undo step, or as part of the open one: undo brings
   * it back with the same handle. Defaults to `false` (removed for good, and
   * its history entries with it).
   */
  undoable?: boolean;
}

/** Options of the {@link Scene} constructor. */
export interface SceneOptions {
  /**
   * Development checks, off by default. Render views ({@link Scene.views},
   * {@link Scene.fieldValues}) are then `Proxy` objects that warn once per
   * scene (`console.warn`, no throw) when read after a scene call that may
   * have moved or freed their buffer. Read-only calls (slot counts,
   * `placement`, `matrix4`, `canUndo`, ...) keep views valid. Proxies are
   * slower and are not genuine typed arrays: pass `view.subarray()` (a plain
   * typed array) to APIs that need one, such as `queue.writeBuffer`. Without
   * `debug`, views are plain typed arrays with no overhead.
   */
  debug?: boolean;
  /**
   * The most bytes the undo history may hold: {@link DEFAULT_HISTORY_BUDGET}
   * (256 MiB) by default. What counts are the patches of edits, placement
   * changes, meshes out of the scene that undo or redo can bring back (about
   * 60 bytes a triangle), and what the application's entries say they hold
   * ({@link HistoryEntry.bytes}). Past it the oldest steps go. A step larger
   * than the whole budget goes as soon as it closes: the action is then
   * permanent, and {@link Scene.onPermanent} tells. A number, 0 or more;
   * at most 4 GiB, so `Infinity` means that. Change it later with
   * {@link Scene.setHistoryBudget}.
   *
   * @example
   * ```ts
   * // Removing a mesh of 10M triangles stays undoable.
   * const scene = new Scene({ historyBudget: 1024 ** 3 });
   * ```
   */
  historyBudget?: number;
}

/** A ray hit from {@link Scene.raycast}, in world coordinates. */
export interface RayHit {
  mesh: MeshHandle;
  /** The triangle slot hit. */
  triangle: number;
  point: Vec3;
  /** The world distance from the ray origin. */
  distance: number;
  /** Barycentric coordinates of `point` in the triangle. */
  barycentric: Vec3;
}

/** Options of {@link Scene.raycast}, in world units. */
export interface RaycastOptions {
  /** Smallest distance that counts as a hit (inclusive). Defaults to 0. */
  minDistance?: number;
  /** Largest distance that counts as a hit (inclusive). Defaults to `Infinity`. */
  maxDistance?: number;
  /** Faces to ignore, by the triangle winding. Defaults to `"none"`. */
  cull?: "none" | "back" | "front";
  /**
   * Look at these meshes only: the others are neither hit nor in the way.
   * Defaults to every mesh; an empty list hits nothing.
   *
   * @example
   * ```ts
   * // What is under the pointer, past the hidden meshes in front of it.
   * const hit = scene.inspect.raycast(origin, direction, { meshes: all.filter(isShown) });
   * ```
   */
  meshes?: readonly MeshHandle[];
}

/** The nearest surface point from {@link Scene.closestPoint}, in world coordinates. */
export interface ClosestHit {
  mesh: MeshHandle;
  /** The triangle slot the point lies on. */
  triangle: number;
  point: Vec3;
  distance: number;
}

/** Options of {@link Scene.closestPoint}, in world units. */
export interface ClosestPointOptions {
  /** Largest distance that counts as found (inclusive). Defaults to `Infinity`. */
  maxDistance?: number;
  /** Search this mesh only. Defaults to every mesh. */
  mesh?: MeshHandle;
}

/** The closest pair between two meshes from {@link Scene.meshDistance}, in world coordinates. */
export interface MeshDistance {
  /** 0 when the surfaces touch or intersect. */
  distance: number;
  /** The point on the first mesh. */
  a: Vec3;
  /** The point on the second mesh. */
  b: Vec3;
  /** The first mesh's triangle slot that `a` lies on. */
  triangleA: number;
  /** The second mesh's triangle slot that `b` lies on. */
  triangleB: number;
}

/** Two meshes within the margin of {@link Scene.findContacts}. */
export interface Contact {
  /** The mesh with the lower id. */
  a: MeshHandle;
  b: MeshHandle;
  /** Whether the meshes intersect or touch, decided exactly. */
  intersecting: boolean;
  /** The distance between the surfaces; 0 when `intersecting`. */
  distance: number;
  /** Triangle slots of `a` within the margin of `b`, ascending. */
  trianglesA: Uint32Array;
  /** Triangle slots of `b` within the margin of `a`, ascending. */
  trianglesB: Uint32Array;
}

/** Options of {@link Scene.findContacts}. */
export interface FindContactsOptions {
  /** Report pairs whose surfaces are at most this far apart (world units). Defaults to 0. */
  margin?: number;
  /** Only these pairs, either way round. Defaults to every pair of meshes. */
  pairs?: readonly (readonly [MeshHandle, MeshHandle])[];
}

/** How a distance field decides which side of the target surface is inside. */
export type SignMode = "auto" | "pseudonormal" | "winding";

/** A signed distance field to add with {@link Scene.addDistanceField}. */
export interface DistanceFieldDesc {
  /** Unique among the fields on `on`. */
  name: string;
  /** The mesh whose vertices carry the values. */
  on: MeshHandle;
  /**
   * The mesh the distances are measured to, or several (at least one, all
   * different, not `on`): a vertex then holds the smallest signed distance
   * over them (the nearest surface, or the deepest penetration), and
   * {@link Scene.fieldNearest} tells which one it came from.
   */
  to: MeshHandle | readonly MeshHandle[];
  /** Largest distance computed (inclusive); farther vertices hold `Infinity`. May be `Infinity`. */
  maxDistance: number;
  /** Defaults to `"auto"`. */
  sign?: SignMode;
}

/**
 * A per-vertex wall-thickness field to add with
 * {@link Scene.addThicknessField}: the distance to the opposite surface
 * along each vertex's smooth normal, in world units (the placement's scale
 * applied, so scaled meshes read scaled).
 *
 * Vertices whose rays escape in both directions (open sheets, the rims of
 * open meshes), dead slots and unused vertices hold NaN; hits beyond
 * `maxDistance` hold `Infinity`. Colour it like any field: NaN takes the
 * rule's `nan` colour, `Infinity` follows `above`.
 */
export interface ThicknessFieldDesc {
  /** Unique among the fields on `on`. */
  name: string;
  /** The mesh whose vertices carry the values. */
  on: MeshHandle;
  /** Largest thickness kept (inclusive); thicker vertices hold `Infinity`. May be `Infinity`. */
  maxDistance: number;
}

/**
 * A per-vertex curvature field to add with
 * {@link Scene.addCurvatureField}: the signed mean curvature at each vertex,
 * in 1/world-units (positive on domes, about `1 / r` on a sphere of radius
 * `r` with outward normals; negative in bowls and dents; zero on flat
 * spots; a saddle takes the sign of its dominant bend).
 *
 * Dead slots and vertices no triangle uses hold NaN; colour it like any
 * field: NaN takes the rule's `nan` colour.
 */
export interface CurvatureFieldDesc {
  /** Unique among the fields on `on`. */
  name: string;
  /** The mesh whose vertices carry the values. */
  on: MeshHandle;
}

/** The state of a field, from {@link Scene.fieldStatus}. */
export interface FieldStatus {
  /** True when the values match the meshes and placements as they are now. */
  current: boolean;
  /**
   * What the latest sign data builds found out about the target meshes,
   * together: `closed` and `consistentOrientation` when every target is, the
   * counts summed, and the first target's `mode`. See
   * {@link Scene.fieldTargetStatus} for each target.
   */
  sign: {
    /** The mode in use (never `"auto"`). */
    mode: Exclude<SignMode, "auto">;
    /** No boundary or non-manifold edge. */
    closed: boolean;
    consistentOrientation: boolean;
    nonManifoldVertices: number;
    degenerateTriangles: number;
  };
}

/** An RGBA8 colour, each channel an integer in 0..255. */
export type Rgba = readonly [r: number, g: number, b: number, a: number];

/**
 * A colormap: a built-in one, or colour stops `[t, rgba]` (at least two, `t`
 * in [0, 1] strictly increasing) interpolated linearly.
 */
export type Colormap =
  | "turbo"
  | "viridis"
  | "coolwarm"
  | "grayscale"
  | { stops: readonly (readonly [t: number, color: Rgba])[] };

/** What to show for a value outside the colour range. */
export type OutOfRange = "clamp" | "base";

/** How {@link Scene.setColoring} turns a field into vertex colours. */
export interface ColorRule {
  /** A field on the coloured mesh. */
  field: FieldHandle;
  map: Colormap;
  /** `[lo, hi]` mapped onto the colormap; finite, `lo < hi`. */
  range: readonly [lo: number, hi: number];
  /** Values below `lo`: the colormap's end colour or `base`. Defaults to `"clamp"`. */
  below?: OutOfRange;
  /** Values above `hi`, including far (`Infinity`): defaults to `"base"`. */
  above?: OutOfRange;
  /** A value within `range` pinned to the middle of the colormap. */
  center?: number;
  /** The `"base"` colour. Defaults to light grey `[200, 200, 200, 255]`. */
  base?: Rgba;
  /** The colour of NaN (dead or unused vertices). Defaults to `[128, 128, 128, 255]`. */
  nan?: Rgba;
}

/** A section plane in world coordinates. */
export interface SectionPlane {
  origin: Readonly<Vec3>;
  /** Points to the plane's `+` side; normalised. */
  normal: Readonly<Vec3>;
}

/** A plane section to add with {@link Scene.addSection}. */
export interface SectionDesc {
  plane: SectionPlane;
  /** The meshes cut, each once. */
  meshes: readonly MeshHandle[];
  /** Whether results carry the filled cross-section. Defaults to `false`. */
  fill?: boolean;
}

/** One chain of a section: a closed loop or an open polyline. */
export interface SectionContour {
  /**
   * World xyz, 3 floats per point. A copy. Where the plane passes exactly
   * through a vertex, the contour repeats that point (a zero-length segment).
   * Rounded to `f32`: far from the world origin that is by up to half of its
   * steps there (0.004 at 1e5). `points64` has them as precise as the mesh.
   */
  points: Float32Array;
  /**
   * The same points in `f64`, as precise as the mesh's own positions however
   * far from the world origin it is. A copy. Always there on a result of this
   * library.
   */
  points64?: Float64Array;
  closed: boolean;
}

/** A section's result for one mesh, from {@link Scene.section}. Copies, in world coordinates. */
export interface SectionResult {
  /** `"stale"` when not computed yet or something changed since: call {@link Scene.updateSections}. */
  status: "current" | "stale";
  contours: SectionContour[];
  /** Summed length of every contour. */
  length: number;
  /** Summed signed area of the closed, oriented contours (positive counter-clockwise about the normal). */
  area: number;
  /**
   * The filled cross-section, when the section has fill on and it was computed.
   * `positions64` are its `positions` before they are rounded to `f32`, as
   * `points64` are a contour's.
   */
  fill?: { positions: Float32Array; positions64?: Float64Array; indices: Uint32Array };
}

/** The closest pair between two meshes' contours, from {@link Scene.sectionGap}. */
export interface SectionGap {
  /** Measured in the plane; 0 when the contours cross or touch. */
  distance: number;
  /** World point on the first mesh's contours. */
  a: Vec3;
  /** World point on the second mesh's contours. */
  b: Vec3;
}

/**
 * An id produced by an earlier op of the same {@link Scene.edit} list: id `i`
 * of the result of op `opIndex` (a vertex of `addVertices`, a triangle of
 * `addTriangles`).
 */
export interface EditRef {
  ref: readonly [opIndex: number, i: number];
}

/**
 * One op of {@link Scene.edit}. Positions are in world space (3 per vertex);
 * ids are vertex or triangle slots, or {@link EditRef}s to ids added earlier
 * in the same list.
 */
export type EditOp =
  | { op: "setPositions"; vertices: Uint32Array | readonly number[]; positions: Positions64 }
  | { op: "addVertices"; positions: Positions64 }
  | { op: "addTriangles"; triangles: readonly (number | EditRef)[] | Uint32Array }
  | { op: "removeTriangles"; triangles: Uint32Array | readonly number[] }
  | { op: "removeVertices"; vertices: Uint32Array | readonly number[] | readonly EditRef[] }
  /**
   * Sets the UVs of vertices (2 values each; undoable like the rest of the
   * edit), `addVertices` ones included. `addVertices` alone gives a mesh with
   * UVs the UV `(0, 0)`, and `setPositions` leaves them as they were.
   *
   * @throws `INVALID_ARGUMENT` on a mesh without UVs.
   */
  | {
      op: "setUvs";
      vertices: Uint32Array | readonly (number | EditRef)[];
      uvs: Float32Array | readonly number[];
    };

/** What {@link Scene.edit} added. */
export interface EditResult {
  /** Per op, in order: the new vertex or triangle ids (empty for ops that add nothing). */
  added: Uint32Array[];
}

/**
 * A boundary loop's content fingerprint, valid while its vertex sequence is
 * unchanged: pass it back to `fillHoles` to pick that loop.
 */
export interface LoopId {
  /** The smallest vertex id on the loop. */
  minVertex: number;
  /** The number of vertices on the loop. */
  len: number;
  /** FNV-1a 64 of the loop's vertex ids. */
  hash: bigint;
}

/** A chain of boundary edges, from {@link Scene.analyze}. */
export interface BoundaryLoop {
  id: LoopId;
  /** In loop order; a closed loop starts at `id.minVertex`. */
  vertices: Uint32Array;
  /** Length of the closed polygon. */
  perimeter: number;
  /** Vector area of the closed polygon. */
  area: number;
  /** `false` for an open chain (never filled). */
  closed: boolean;
  /** `false` when the loop touches a non-manifold edge, an unordered pinch or an orientation seam. */
  clean: boolean;
}

/** Triangles connected through shared edges, from {@link Scene.analyze}. */
export interface MeshComponent {
  /** Ascending. */
  triangles: Uint32Array;
  area: number;
  /** No boundary and no non-manifold edge. */
  closed: boolean;
  /** A void of a hollow solid: closed, wound inward, and inside the material of the components around it. */
  cavity: boolean;
}

/**
 * The defects of a mesh, from {@link Scene.analyze}. Lists with a count beside
 * them keep their first `maxListed` entries; counts are exact.
 */
export interface Analysis {
  loops: BoundaryLoop[];
  /** Groups of two or more coincident vertices. */
  coincidentGroups: number;
  /** The groups, by smallest id, each ascending. */
  coincident: Uint32Array[];
  /** Degenerate triangles (repeated vertex or near-zero area). */
  degenerate: number;
  degenerateList: Uint32Array;
  /** Triangles repeating the vertex set of a triangle with a smaller id. */
  duplicate: number;
  duplicateList: Uint32Array;
  /** Edges with three or more triangles. */
  nonManifoldEdges: number;
  /** Those edges as `[min, max]`, ascending. */
  nonManifoldEdgeList: [number, number][];
  nonManifoldVertices: Uint32Array;
  /** Vertices whose triangle fan splits into several pieces. */
  pinchVertices: Uint32Array;
  components: MeshComponent[];
  /** Interior edges used in the same direction by both their triangles. */
  orientationConflicts: number;
  /** Whether two triangles sharing no vertex intersect; `null` when not checked. */
  selfIntersects: boolean | null;
}

/**
 * Scalar measurements of a mesh, from {@link Scene.measure}. The report is
 * in world coordinates (the placement applied), so scaled meshes measure
 * scaled. Thickness (#116) and curvature (#117) build on this.
 */
export interface MeasureResult {
  /** The total triangle area; always defined. */
  area: number;
  /**
   * The enclosed volume, or `null` when the mesh is not watertight (open
   * or non-manifold), with `volumeReason` saying why. The volume is the
   * absolute signed sum, so inconsistent winding does not fail the call:
   * it only shows up in `orientationConflicts`, while partly cancelling
   * the number. Require `orientationConflicts === 0` for a strict reading.
   */
  volume: number | null;
  /** No boundary loop or open chain and no non-manifold edge. */
  closed: boolean;
  /** Why `volume` is `null`; `null` exactly when `closed`. */
  volumeReason: "open" | "non-manifold" | null;
  /** The boundary loops and open chains, as `analyze` reports them. */
  boundaryLoops: number;
  /** How many edges have three or more triangles. */
  nonManifoldEdges: number;
  /** Interior edges used in the same direction by both their triangles. */
  orientationConflicts: number;
}

/**
 * Options of {@link Scene.analyze}. Distances are in mesh units; with a
 * rigid placement local and world distances agree, with a scaled one local
 * distances are in unscaled units.
 */
export interface AnalyzeOptions {
  /**
   * Vertices at most this far apart count as coincident. Defaults to 0 (exact
   * duplicates). Converted to `f32`: a value below the `f32` range rounds to 0.
   */
  weldTolerance?: number;
  /**
   * Check for self-intersection with the mesh's BVH. A stale `"manual"` mesh
   * throws `STALE_BVH`; others are brought up to date first. Defaults to `false`.
   */
  selfIntersection?: boolean;
  /** The most entries kept in each counted list. Defaults to 1000. */
  maxListed?: number;
}

/** Which normal direction `inflate` pushes vertices along. */
export type InflateMethod = "vertexNormal" | "averageNormal" | "strokeNormal";

/** Surface relaxation kernel for `smooth`. */
export type SmoothMethod = "taubin" | "laplacian" | "hcLaplacian" | "cotangent";

/** Spatial or elastic kernel for `grab`. */
export type GrabMethod = "sphere" | "geodesic" | "kelvinlet";

/** Which side(s) of the brush plane `flatten` projects toward the plane. */
export type FlattenMode = "both" | "peaks" | "valleys";

/** Footprint profile for `clay`. */
export type ClayProfile = "round" | "strips";

/** Rotational kernel for `twist`. */
export type TwistMethod = "vortex" | "kelvinlet";

/** Surface offsetting / reconstruction algorithm for `repair(mesh, { op: "offset", ... })`. */
export type OffsetAlgorithm = "normal" | "fhEdt" | "bvhSdf";

/**
 * Composable per-vertex surface feature mask multiplied into a brush's
 * spatial falloff.
 */
export type SurfaceFilter =
  | { kind: "none" }
  | { kind: "peaksOnly"; threshold?: number; contrast?: number }
  | { kind: "valleysOnly"; threshold?: number; contrast?: number }
  | { kind: "normalAngle"; normal?: Readonly<Vec3>; maxAngleDeg?: number };

/** Mirror symmetry axes across local coordinate planes `x = 0`, `y = 0`, `z = 0`. */
export interface Symmetry {
  x?: boolean;
  y?: boolean;
  z?: boolean;
}

/**
 * One sculpt brush, stroke capture, or dynamic-topology operation for
 * {@link Scene.sculpt} (and accepted identically by {@link Scene.repair}).
 * Distances are in local mesh units.
 */
export type SculptOp =
  | {
      op: "inflate";
      /** Brush center in local mesh coordinates, as in `views(mesh).positions()`. */
      center: Readonly<Vec3>;
      radius: number;
      falloff: "linear" | "smooth";
      /** Displacement scale; negative pulls instead of pushing. */
      strength: number;
      /** Normal evaluation mode; unset means `"vertexNormal"`. */
      method?: InflateMethod;
      /** Optional per-vertex surface feature mask. */
      filter?: SurfaceFilter;
      /** Optional mirror symmetry across local coordinate planes. */
      symmetry?: Symmetry;
      /** Vertices this op must hold in place, or move less. */
      protect?: VertexProtection;
    }
  | {
      op: "smooth";
      /** Brush center in local mesh coordinates, as in `views(mesh).positions()`. */
      center: Readonly<Vec3>;
      radius: number;
      falloff: "linear" | "smooth";
      /** Displacement scale; the per-vertex weight is `strength * falloff`. */
      strength: number;
      /** How many relaxation cycles to run; 0 moves nothing. */
      cycles: number;
      /** Relaxation kernel; unset means `"taubin"`. */
      method?: SmoothMethod;
      /** Optional per-vertex surface feature mask. */
      filter?: SurfaceFilter;
      /** Optional mirror symmetry across local coordinate planes. */
      symmetry?: Symmetry;
      /** Vertices this op must hold in place, or move less. */
      protect?: VertexProtection;
    }
  | {
      op: "relax";
      /** Brush center in local mesh coordinates, as in `views(mesh).positions()`. */
      center: Readonly<Vec3>;
      radius: number;
      falloff: "linear" | "smooth";
      /** Displacement scale; the per-vertex weight is `strength * falloff`. */
      strength: number;
      /** How many plain Laplacian passes to run; 0 moves nothing. */
      cycles: number;
      /** Optional per-vertex surface feature mask. */
      filter?: SurfaceFilter;
      /** Optional mirror symmetry across local coordinate planes. */
      symmetry?: Symmetry;
      /** Vertices this op must hold in place, or move less. */
      protect?: VertexProtection;
    }
  | {
      op: "grab";
      /** Brush center in local mesh coordinates, as in `views(mesh).positions()`. */
      center: Readonly<Vec3>;
      radius: number;
      falloff: "linear" | "smooth";
      /** Displacement scale; the per-vertex offset is `strength * falloff * direction`. */
      strength: number;
      /** The drag vector in local coordinates; zero moves nothing. */
      direction: Readonly<Vec3>;
      /** Spatial or elastic kernel; unset means `"sphere"`. */
      method?: GrabMethod;
      /** Elastic Poisson ratio in `[0, 0.5]` for `"kelvinlet"`; unset means `0.4`. */
      poisson?: number;
      /** Evaluate offsets from stroke-start rest positions (`captureStrokeState`). */
      fromStroke?: boolean;
      /** Automatically widen brush reach on tangential surface drags to prevent fold-over. */
      adaptiveReach?: boolean;
      /** Optional per-vertex surface feature mask. */
      filter?: SurfaceFilter;
      /** Optional mirror symmetry across local coordinate planes. */
      symmetry?: Symmetry;
      /** Vertices this op must hold in place, or move less. */
      protect?: VertexProtection;
    }
  | {
      op: "flatten";
      /** Brush center in local mesh coordinates, as in `views(mesh).positions()`. */
      center: Readonly<Vec3>;
      radius: number;
      falloff: "linear" | "smooth";
      /** Projection blend scale toward the brush plane. */
      strength: number;
      /** Which side(s) of the plane to project; unset means `"both"`. */
      mode?: FlattenMode;
      /** Explicit plane origin in local coordinates; unset fits the falloff-weighted centroid. */
      planeOrigin?: Readonly<Vec3>;
      /** Explicit non-zero plane normal in local coordinates; unset fits the falloff-weighted average normal. */
      planeNormal?: Readonly<Vec3>;
      /** Optional per-vertex surface feature mask. */
      filter?: SurfaceFilter;
      /** Optional mirror symmetry across local coordinate planes. */
      symmetry?: Symmetry;
      /** Vertices this op must hold in place, or move less. */
      protect?: VertexProtection;
    }
  | {
      op: "crease";
      /** Brush center in local mesh coordinates, as in `views(mesh).positions()`. */
      center: Readonly<Vec3>;
      radius: number;
      falloff: "linear" | "smooth";
      /** Normal groove/ridge scale (`< 0` carves a crease, `> 0` raises a ridge, `0` pinches only). */
      strength: number;
      /** Tangent-plane radial pinch factor in `[0, 1]`; unset means `0.5`. */
      pinch?: number;
      /** Optional per-vertex surface feature mask. */
      filter?: SurfaceFilter;
      /** Optional mirror symmetry across local coordinate planes. */
      symmetry?: Symmetry;
      /** Vertices this op must hold in place, or move less. */
      protect?: VertexProtection;
    }
  | {
      op: "clay";
      /** Brush center in local mesh coordinates, as in `views(mesh).positions()`. */
      center: Readonly<Vec3>;
      radius: number;
      falloff: "linear" | "smooth";
      /** Buildup/carve scale (`> 0` builds up, `< 0` carves down). */
      strength: number;
      /** Footprint profile (`"round"` or `"strips"`); unset means `"round"`. */
      profile?: ClayProfile;
      /** Optional stroke tangent direction in local coordinates for `"strips"`. */
      tangent?: Readonly<Vec3>;
      /** Optional per-vertex surface feature mask. */
      filter?: SurfaceFilter;
      /** Optional mirror symmetry across local coordinate planes. */
      symmetry?: Symmetry;
      /** Vertices this op must hold in place, or move less. */
      protect?: VertexProtection;
    }
  | {
      op: "twist";
      /** Brush center in local mesh coordinates, as in `views(mesh).positions()`. */
      center: Readonly<Vec3>;
      radius: number;
      falloff: "linear" | "smooth";
      /** Twist angle scale in radians. */
      strength: number;
      /** Rotational kernel; unset means `"vortex"`. */
      method?: TwistMethod;
      /** Explicit non-zero twist axis in local coordinates; unset uses the average brush normal. */
      axis?: Readonly<Vec3>;
      /** Optional per-vertex surface feature mask. */
      filter?: SurfaceFilter;
      /** Optional mirror symmetry across local coordinate planes. */
      symmetry?: Symmetry;
      /** Vertices this op must hold in place, or move less. */
      protect?: VertexProtection;
    }
  | {
      /**
       * Snapshots lazy stroke-start rest positions and smooth normals for
       * `inflate` (`method: "strokeNormal"`) and `grab` (`fromStroke: true`).
       * Not an edit: no undo step, and it must be the only op of its list.
       */
      op: "captureStrokeState";
      /** Keep an already active stroke snapshot on this mesh. Unset means `false`. */
      onlyIfMissing?: boolean;
    }
  | {
      op: "remesh";
      /** Region center in local mesh coordinates, as in `views(mesh).positions()`. */
      center: Readonly<Vec3>;
      radius: number;
      /** Target edge length; unset means the mesh-wide mean edge length. */
      targetLength?: number;
      /** Maximum split/collapse/flip rounds; unset means the default (10). */
      maxRounds?: number;
      /** Split long edges only (no collapses, no flips); unset means a full pass. */
      splitOnly?: boolean;
    }
  | {
      /**
       * Records each vertex's longest edge as its rest size, for
       * `splitStretched`. Run it before the deformation starts. Not an edit:
       * no undo step, and it must be the only op of its list. Running it again
       * accepts the mesh as it is then as the new rest shape; `onlyIfMissing`
       * avoids that. The sizes last until a topology edit other than
       * `splitStretched`, or an undo or redo of an edit from before the capture;
       * undoing a topology edit from after it brings them back.
       */
      op: "captureRestSizes";
      /** Keep rest sizes the mesh still holds. Unset means `false`. */
      onlyIfMissing?: boolean;
    }
  | {
      /**
       * Splits the edges a deformation stretched, and nothing else: an edge
       * splits once it is past `limit` times the smaller rest size of its
       * endpoints, measured by `captureRestSizes`. Existing vertices keep their
       * ids and positions, nothing collapses or flips, and a triangle with no
       * split edge keeps its slot. Fails while the mesh holds no valid rest
       * sizes: see `captureRestSizes`.
       */
      op: "splitStretched";
      /** Region center in local mesh coordinates; edges with an endpoint in the region are checked. */
      center: Readonly<Vec3>;
      radius: number;
      /** Multiple of the rest size an edge may reach, above 1; unset means 4/3. */
      limit?: number;
      /** Most interior splits per call, the longest first; boundary edges do not count. Unset means 2^20. */
      maxSplits?: number;
      /** New interior vertices follow the surface's curvature; `false` uses midpoints. Unset means `true`. */
      smooth?: boolean;
      /**
       * With `smooth`, the angle in degrees past which two faces count as
       * separated by a crease, in `(0, 180]`; unset means 45. A new vertex on
       * such an edge sits at its midpoint, and faces beyond it do not tilt a
       * curved point. A gentler crease rounds off, and a flat face beside it
       * bulges: at 45, 0.20 beside a 30 degree crease on a 6.0 edge. Set it below
       * a model's gentlest crease to keep that crease's flat faces flat; a coarse
       * curved surface then rounds less.
       */
      sharpAngle?: number;
    };

/** Domain preset for {@link AutoRepairRequest}. */
export type AutoRepairPreset = "general" | "scan3d" | "print3d" | "cadImport";

/** Strategy for {@link resolveSelfIntersections} and {@link AutoRepairRequest}. */
export type SelfIntersectionMode = "none" | "deleteAndFill" | "cutAndStitch" | "voxelHeal";

/** Options for the `"makeManifold"` repair op. */
export interface ManifoldOptions {
  /** Remove exact duplicate triangles sharing the same unordered vertex triple. Defaults to `true`. */
  removeDuplicates?: boolean;
  /** Prune small dangling boundary fins attached to non-manifold edges. Defaults to `true`. */
  pruneFins?: boolean;
  /** Separate non-manifold edges (`> 2` incident faces) across sheets. Defaults to `true`. */
  splitNonManifoldEdges?: boolean;
  /** Separate pinch (bow-tie) vertices into distinct fan components. Defaults to `true`. */
  splitPinchVertices?: boolean;
}

/** Options for the `"resolveSelfIntersections"` repair op. */
export interface SelfIntersectOptions {
  /** Resolution mode. Defaults to `"deleteAndFill"`. */
  mode?: SelfIntersectionMode;
  /** Number of 1-ring neighbor layers deleted around colliding faces (`"deleteAndFill"` and local fallback). Defaults to `1`. */
  ringExpansion?: number;
  /** Explicit voxel pitch in mesh units for `"voxelHeal"`. Omit for automatic sizing. */
  voxelSize?: number;
  /** Maximum voxel count for `"voxelHeal"` (`>= 64`). Defaults to `16_777_216` (`256^3`). */
  maxVoxels?: number;
  /** Optional hole boundary edge cap passed to `fillHoles`. Defaults to unbounded. */
  maxHoleEdges?: number;
  /** Whether hole patches in `"deleteAndFill"` are faired. Defaults to `true`. */
  fair?: boolean;
  /** Spatial weld tolerance for shared cut seam vertices in `"cutAndStitch"`. Defaults to `1e-5`. */
  stitchTolerance?: number;
}

/** Options for the `"cleanupSlivers"` repair op. */
export interface SliverOptions {
  /** Maximum allowed circumradius-to-2-inradius aspect ratio (`>= 1`). Defaults to `20`. */
  maxAspectRatio?: number;
  /** Minimum interior angle threshold in degrees (`[0, 60]`). Defaults to `2`. */
  minAngleDeg?: number;
  /** Maximum interior angle threshold in degrees (`[60, 180]`). Defaults to `176`. */
  maxAngleDeg?: number;
  /** Maximum cleanup passes over the mesh. Defaults to `3`. */
  maxIterations?: number;
}

/**
 * One repair operation for {@link Scene.repair}. Distances and areas are in
 * the mesh's own units: before its placement's scale, so equal to world units
 * unless it has one. They are converted to `f32`, so a tolerance or area below
 * the `f32` range rounds to 0.
 */
export type RepairOp =
  | SculptOp
  | { op: "weld"; tolerance: number }
  | { op: "removeDegenerate"; areaEpsilon?: number; removeUnusedVertices?: boolean }
  | {
      op: "removeSmallComponents";
      minTriangles?: number;
      minArea?: number;
      /** Keep the largest component even when it is below a bound. Default `true`. */
      keepLargest?: boolean;
      /**
       * Keep the cavities (see {@link MeshComponent.cavity}) of the components
       * that stay, however small they are: removing one fills a void of a
       * hollow solid. Default `true`. A cavity of a removed component goes
       * with it.
       */
      keepCavities?: boolean;
    }
  | { op: "orient" }
  | ({ op: "makeManifold" } & ManifoldOptions)
  | ({ op: "resolveSelfIntersections" } & SelfIntersectOptions)
  | ({ op: "cleanupSlivers" } & SliverOptions)
  | {
      op: "fillHoles";
      maxEdges?: number;
      maxPerimeter?: number;
      maxArea?: number;
      loops?: readonly LoopId[];
      allowUnclean?: boolean;
      fair?: boolean;
      dpLimit?: number;
      /** Reject a minimum-weight triangulation past this dihedral, in radians. */
      maxDihedral?: number;
      /** Stop refining a patch once it has this many new vertices. */
      maxRefineVertices?: number;
    }
  | {
      op: "bridgeLoops";
      /** The two loops to connect, from `analyze(mesh).loops`. Order is insignificant. */
      loops: readonly [LoopId, LoopId];
      /** Maximum vertices per loop; unset means the default (128). */
      maxEdges?: number;
    }
  | {
      op: "offset";
      /**
       * Offset distance in local mesh units.
       * - `"normal"` (default): moves vertices along smooth normals (`0` moves nothing).
       * - `"fhEdt"` / `"bvhSdf"`: on closed outward-wound solids, positive expands,
       *   negative shrinks, and `0` voxel-remeshes at the current surface; on open
       *   sheets, `distance > 0` builds a closed thickened shell and `distance <= 0`
       *   throws `INVALID_ARGUMENT`. Drops UVs (`uvsDropped: true`, undoable).
       */
      distance: number;
      /** Offsetting algorithm; defaults to `"normal"`. */
      algorithm?: OffsetAlgorithm;
      /**
       * Grid spacing in local mesh units for `"fhEdt"` and `"bvhSdf"`; must be
       * positive and finite when provided. Omit for automatic (`bbox_diag / 64`,
       * clamped to `maxVoxels`). Ignored when `algorithm` is `"normal"`.
       */
      voxelSize?: number;
      /**
       * Maximum 3D grid voxel count (`nx * ny * nz`) for `"fhEdt"` and `"bvhSdf"`;
       * must be an integer `>= 64`. Defaults to `16_777_216` (`256^3`).
       */
      maxVoxels?: number;
    }
  | {
      op: "shell";
      /**
       * Wall thickness in the mesh's own units (before its placement's
       * scale): the input surface stays and gains a reversed copy one thickness against its
       * smooth normals, with every boundary rim stitched shut. Must be
       * positive and finite.
       */
      thickness: number;
    }
  | {
      op: "simplify";
      /**
       * Stop once this many triangles are alive; must be at least 1 when set.
       * Optional when `targetRatio` or `maxDeviation` is provided; a target
       * at or above the live count leaves the mesh alone.
       */
      targetTriangles?: number;
      /**
       * Target fraction of live input triangles in `(0, 1]`. When provided,
       * resolves the triangle budget to `(live * targetRatio).round().max(1)`.
       */
      targetRatio?: number;
      /**
       * Maximum allowed root-quadric geometric deviation; collapses exceeding
       * `maxDeviation^2` stop or skip cleanly.
       */
      maxDeviation?: number;
      /** Keep boundary vertices in place; defaults to `true`. */
      preserveBoundary?: boolean;
      /**
       * Use Hoppe appearance-aware UV quadrics, protect UV chart borders, and
       * block collapses that fold 2D UV triangles; defaults to `false`.
       */
      preserveUvs?: boolean;
      /**
       * Penalize perpendicular displacement off sharp dihedral creases above
       * `creaseAngleDeg` and lock crease corners; defaults to `false`.
       */
      lockCreases?: boolean;
      /**
       * Dihedral angle threshold in degrees (`[0, 180]`) for feature creases
       * when `lockCreases` is enabled; defaults to `30`.
       */
      creaseAngleDeg?: number;
      /**
       * Reject collapses that invert any 1-ring incident triangle normal by
       * `90` degrees or more; defaults to `true`.
       */
      preventNormalInversion?: boolean;
    }
  | {
      op: "remeshSurface";
      /** Uniform `"isotropic"` (default) or curvature-`"adaptive"` edge sizing. */
      mode?: SurfaceRemeshMode;
      /** Nominal target edge length in local mesh units (positive finite). */
      targetEdgeLength: number;
      /**
       * Lower edge-length bound in `"adaptive"` mode; defaults to
       * `0.35 * targetEdgeLength`.
       */
      minEdgeLength?: number;
      /**
       * Upper edge-length bound in `"adaptive"` mode; defaults to
       * `2 * targetEdgeLength`.
       */
      maxEdgeLength?: number;
      /**
       * Number of split/collapse/flip/relax/reproject passes (capped at `64`);
       * defaults to `5`.
       */
      iterations?: number;
      /** Tangential relaxation strength in `[0, 1]`; defaults to `0.5`. */
      smoothStrength?: number;
      /**
       * Reproject moved interior vertices onto the input reference surface via
       * BVH; defaults to `true`.
       */
      projectToSurface?: boolean;
      /** Keep open boundary vertices fixed; defaults to `true`. */
      lockBoundaries?: boolean;
      /**
       * Detect sharp dihedral edges above `creaseAngleDeg` and preserve sharp
       * creases and corners; defaults to `true`.
       */
      lockCreases?: boolean;
      /**
       * Dihedral angle threshold in degrees (`[0, 180]`) for feature creases;
       * defaults to `30`.
       */
      creaseAngleDeg?: number;
    }
  | {
      op: "subdivide";
      /**
       * Subdivision scheme; only `"loop"` exists. Defaults to `"loop"`.
       */
      method?: "loop";
      /**
       * How many times to split every triangle; must be an integer of at
       * least 1. Each level quadruples the triangle count. Defaults to `1`.
       */
      levels?: number;
    };

/** What `weld` did. */
export interface WeldReport {
  mergedVertices: number;
  removedTriangles: number;
}

/** What `removeDegenerate` did. */
export interface DegenerateReport {
  removedTriangles: number;
  removedVertices: number;
}

/** What `removeSmallComponents` did. */
export interface RemoveReport {
  removedComponents: number;
  removedTriangles: number;
  removedVertices: number;
}

/** What `orient` did. */
export interface OrientReport {
  flippedTriangles: number;
  patches: number;
  nonOrientablePatches: number;
  flippedOutwardComponents: number;
}

/** A loop `fillHoles` filled. */
export interface FilledLoop {
  /** The loop as it was before the fill. */
  id: LoopId;
  trianglesAdded: number;
  /** Vertices added by refinement. */
  verticesAdded: number;
  /** Whether fairing converged; `true` when it did not run. */
  converged: boolean;
  /** The Laplacian weights fairing used; `null` when it did not run. */
  weights: "cotangent" | "uniform" | null;
  /** Whether refinement stopped early on its vertex budget or rounds. */
  refineCapped: boolean;
}

/** What `fillHoles` did, each list in loop order. */
export interface FillReport {
  filled: FilledLoop[];
  /** Loops left out: beyond a bound, or unclean (or open). */
  skipped: { id: LoopId; reason: "bounds" | "unclean" | "uvSeam" }[];
  /** Selected loops that could not be filled; they stay open. */
  failed: { id: LoopId; reason: "projectionFolds" | "noValidTriangulation" | "solver" }[];
}

/**
 * Vertices a brush op holds back, with optional geodesic soft-band feathering.
 * After the op runs, each listed vertex's move is scaled by its weight: `0`
 * leaves it at exactly the bytes it had, `1` keeps the whole move. When
 * `band > 0`, vertices within geodesic surface distance `band` of `0`-weight
 * vertices feather smoothly across `[0, band]`. The op's report describes its
 * own move before scaling, and it stays one undo step; an op alone whose brush
 * holds only vertices at `0` reports 0 and leaves no step.
 *
 * @throws `INVALID_ARGUMENT` when a vertex is not alive, a weight is outside
 * `[0, 1]`, `band` is negative or non-finite, or the lists differ in length.
 */
export interface VertexProtection {
  /** The vertex slots to protect. */
  vertices: Indices;
  /** One weight per vertex, each in `[0, 1]`; unset holds every listed vertex fully (all `0`). */
  weights?: ArrayLike<number>;
  /** Geodesic soft-falloff transition band width in local units around `0`-weight vertices; unset means `0`. */
  band?: number;
}

/** What `inflate` did. */
export interface InflateReport {
  moved: number;
  maxDisplacement: number;
}

/** What `smooth` did. */
export interface SmoothReport {
  moved: number;
  maxDisplacement: number;
}

/** What `flatten` did. */
export interface FlattenReport {
  moved: number;
  maxDisplacement: number;
}

/** What `crease` did. */
export interface CreaseReport {
  moved: number;
  maxDisplacement: number;
}

/** What `clay` did. */
export interface ClayReport {
  moved: number;
  maxDisplacement: number;
}

/** What `twist` did. */
export interface TwistReport {
  moved: number;
  maxDisplacement: number;
}

/** What `captureStrokeState` did: nothing to report. */
export type CaptureStrokeReport = Record<string, never>;

/** Edge sizing strategy for `remeshSurface`. */
export type SurfaceRemeshMode = "isotropic" | "adaptive";

/** What `remeshSurface` did. */
export interface SurfaceRemeshReport {
  /** Alive triangles before remeshing. */
  initialTriangles: number;
  /** Alive triangles after remeshing. */
  finalTriangles: number;
  /** Edge splits performed across all passes. */
  splits: number;
  /** Edge collapses performed across all passes. */
  collapses: number;
  /** Valence-reducing interior edge flips performed across all passes. */
  flips: number;
  /** Iterations executed. */
  iterationsRun: number;
  /** Whether a UV channel existed and was dropped undoably. */
  uvsDropped: boolean;
}

/** What `remesh` did. */
export interface RemeshReport {
  splits: number;
  collapses: number;
  flips: number;
  rounds: number;
}

/** What `splitStretched` did. */
export interface StretchReport {
  splits: number;
  /** Edges still past the limit because `maxSplits` ran out, for a later call. */
  remaining: number;
  /**
   * `new, a, b` per split, in order: the new vertex and its edge's endpoints,
   * which may be new vertices from earlier in the list. For a caller that holds
   * per-vertex state of its own and has to carry it over.
   */
  vertices: Uint32Array;
}

/** What `captureRestSizes` did: nothing to report. */
export type CaptureRestReport = Record<string, never>;

/** What `bridgeLoops` did. */
export interface BridgeReport {
  trianglesAdded: number;
}

/** What `grab` did. */
export interface GrabReport {
  moved: number;
  maxDisplacement: number;
}

/** What `relax` did. */
export interface RelaxReport {
  moved: number;
  maxDisplacement: number;
}

/** What `offset` did. */
export interface OffsetReport {
  moved: number;
  maxDisplacement: number;
  /** Degenerate triangles the cleanup pass removed. */
  degenerateRemoved: number;
  /** Vertices removed (cleanup pass for `"normal"`, replaced + cleanup for volumetric). */
  verticesRemoved: number;
  /** New vertices added by Marching Cubes (`0` for `"normal"`). */
  verticesAdded: number;
  /** New triangles added by Marching Cubes (`0` for `"normal"`). */
  trianglesAdded: number;
  /** Original triangles replaced (`0` for `"normal"`). */
  trianglesRemoved: number;
  /** Voxel spacing used in local mesh units (`0` for `"normal"`). */
  voxelSize: number;
  /** Whether the `"uv"` channel was dropped (`false` for `"normal"` or meshes without UVs). */
  uvsDropped: boolean;
}

/** What `shell` did. */
export interface ShellReport {
  /** Copy vertices added. */
  verticesAdded: number;
  /** Copy and wall triangles added. */
  trianglesAdded: number;
  /** Boundary rims stitched to their copy. A closed mesh has none. */
  loopsClosed: number;
  /** Degenerate triangles the cleanup pass removed. */
  degenerateRemoved: number;
  /** Vertices the cleanup pass removed. */
  verticesRemoved: number;
}

/** What `simplify` did. */
export interface SimplifyReport {
  /** Edge collapses performed. */
  collapsed: number;
  /** Triangles removed (one per boundary collapse, two per interior one). */
  trianglesRemoved: number;
  /** Vertices removed (one per collapse). */
  verticesRemoved: number;
  /** Maximum root-quadric geometric error observed across accepted collapses. */
  maxDeviationAchieved: number;
}

/** What `subdivide` did. */
export interface SubdivideReport {
  /** Vertices added, one per subdivided edge per level. */
  verticesAdded: number;
  /** Triangles added: three per subdivided triangle per level. */
  trianglesAdded: number;
}

/** What `makeManifold` did. */
export interface ManifoldReport {
  removedDuplicateTriangles: number;
  prunedFinTriangles: number;
  splitNonManifoldEdges: number;
  splitPinchVertices: number;
  verticesAdded: number;
  removedVertices: number;
}

/** What `resolveSelfIntersections` did. */
export interface SelfIntersectReport {
  initialPairs: number;
  remainingPairs: number;
  removedTriangles: number;
  addedTriangles: number;
  modeUsed: SelfIntersectionMode;
  uvsDropped: boolean;
}

/** What `cleanupSlivers` did. */
export interface SliverReport {
  collapsedNeedles: number;
  flippedCaps: number;
  removedDegenerate: number;
  removedVertices: number;
}

/** Options of {@link Scene.join}. */
export interface JoinOptions {
  /** The loop on the target, from `analyze(target).loops`. */
  loopA: LoopId;
  /** The loop on the source, from `analyze(source).loops`. */
  loopB: LoopId;
  /** Maximum vertices per loop; unset means the default (128). */
  maxEdges?: number;
}

/** What {@link Scene.join} did. */
export interface JoinReport {
  /** Source vertices copied into the target. */
  verticesAdded: number;
  /** Source triangles copied into the target. */
  trianglesAdded: number;
  /** Bridge triangles between the two loops. */
  bridgeTrianglesAdded: number;
}

/** Options of {@link Scene.register}. */
export interface RegisterOptions {
  /** The most solver steps. 0 only measures the current placement. Default 50. */
  maxIterations?: number;
  /**
   * Stops when one step moves every point by at most this fraction of the
   * moving mesh's extent (the largest distance of its points from their
   * centroid). Default `1e-6`.
   */
  tolerance?: number;
  /**
   * The fraction of the moving mesh expected to lie over the fixed one, in
   * `(0, 1]`: each iteration uses that many of its points, closest first, so
   * the rest (the part beyond the overlap, and outliers) do not pull the
   * result. Set it a little below the true overlap for partial scans.
   * Default 1: every point counts, and nothing is rejected.
   */
  overlap?: number;
  /** Points farther than this from the fixed mesh (world units) are not used. Default: no limit. */
  maxDistance?: number;
  /**
   * The most points of the moving mesh to use, evenly spaced over its
   * triangles' centroids and its vertices. `rmse` is measured on these.
   * Default 100,000.
   */
  maxSamples?: number;
  /**
   * Whether a good result becomes the moving mesh's placement, as one undo
   * step: it must converge, with `rmse` within `maxRmse` and at least half of
   * the points `overlap` expects in range. Anything else is not applied,
   * whatever this says; {@link RegisterResult.notApplied} says why. Default
   * `true`.
   */
  apply?: boolean;
  /**
   * The largest `rmse` (world units) that may be applied, to keep a wrong local
   * minimum from moving the mesh. Default: 1% of the moving points' extent,
   * reported as {@link RegisterResult.maxRmse}. Scans noisier than that need
   * their own limit; `Infinity` turns the guard off.
   */
  maxRmse?: number;
}

/** Why {@link Scene.register} did not apply its result. */
export type RegisterNotApplied = "notRequested" | "notConverged" | "rmseAboveLimit" | "tooFewInliers";

/**
 * A rigid motion the data do not determine, in world coordinates: a point `p`
 * moves along `translation + rotation x (p - about)`, scaled so that the moving
 * mesh's points move by 1 (root mean square).
 */
export interface RegisterMotion {
  translation: Vec3;
  /** The rotation part, as an axis scaled by its rate. */
  rotation: Vec3;
  /** The point the rotation turns about: the moved points' centroid. */
  about: Vec3;
  /** The rmse of the other pose found along this motion, which fits as well. */
  alternativeRmse: number;
}

/**
 * Why {@link Scene.register} stopped:
 * - `"converged"`: a step fell below the tolerance, and restarting from displaced
 *   poses came back to the result, or only found worse fits: the data determine
 *   every rigid motion locally.
 * - `"maxIterations"`: the steps ran out first, with no motion found undetermined.
 * - `"underconstrained"`: the data do not determine the pose. A restart stayed
 *   displaced with a fit as good, as for a plane's slide, or a sphere's or a
 *   cylinder's spin, even when facets or noise let the iteration settle with a
 *   tiny `rmse`. {@link RegisterResult.undetermined} names the motions, and the
 *   pose along them is arbitrary.
 * - `"tooFewCorrespondences"`: fewer than six points have a usable closest
 *   point.
 * - `"diverged"`: a step took points out of the range the query can represent.
 */
export type RegisterStatus = "converged" | "maxIterations" | "underconstrained" | "tooFewCorrespondences" | "diverged";

/** What {@link Scene.register} found. */
export interface RegisterResult {
  /**
   * The moving mesh's aligned placement, with its scale unchanged: the
   * converged result, or the best estimate when it did not converge.
   */
  placement: Placement;
  /**
   * The root mean square distance (world units) from the used points to the
   * fixed mesh at `placement`; `Infinity` when no point has a closest point.
   */
  rmse: number;
  /** Solver steps taken. */
  iterations: number;
  /**
   * `status === "converged"`. ICP is local, so this says the iteration settled
   * and the data determine the result locally, not that it found the right
   * alignment: a far guess can settle in a wrong minimum. `maxRmse` guards
   * applying against that.
   */
  converged: boolean;
  /** Why iteration stopped. */
  status: RegisterStatus;
  /** Whether `placement` was set on the moving mesh. */
  applied: boolean;
  /** Why it was not; `null` exactly when `applied`. */
  notApplied: RegisterNotApplied | null;
  /** The `rmse` limit that applied (world units). */
  maxRmse: number;
  /** Points of the moving mesh sampled. */
  samples: number;
  /** Sampled points used at `placement`: the rest were trimmed or out of range. */
  inliers: number;
  /**
   * The smallest eigenvalue of the solver's normal equations over the largest
   * at the last step, in `[0, 1]`; 0 when no step ran. Geometry only, with no
   * reference to noise: a low value warns of a weak motion, but a high one does
   * not show that it is determined. That is `undetermined`.
   */
  conditioning: number;
  /** The motions the data do not determine; non-empty only when `"underconstrained"`. */
  undetermined: RegisterMotion[];
}

/** Options of {@link Scene.cutByPlane}. */
export interface CutOptions {
  /**
   * Close both openings with flat, unfaired patches, across UV seams on a
   * mesh with UVs. Defaults to `true`; without it both parts keep the open
   * rim the cut leaves.
   */
  cap?: boolean;
}

/** What {@link Scene.cutByPlane} did. */
export interface CutReport {
  /** The original handle, now holding the `+` side. */
  kept: MeshHandle;
  /** The new handle holding the `-` side. */
  removed: MeshHandle;
  /** Alive triangles of {@link CutReport.kept}, cap included. */
  keptTriangles: number;
  /** Alive triangles of {@link CutReport.removed}, cap included. */
  removedTriangles: number;
  /** Cap triangles added on both sides together. */
  capTriangles: number;
}

/** Which boolean for {@link Scene.boolean} to compute. */
export type BooleanOp = "union" | "subtract" | "intersect";

/** Execution backend for boolean CSG operations. */
export type BooleanMethod = "manifold" | "bvhSdf" | "fhEdt";

/** Options for {@link Scene.boolean}, {@link Scene.booleanBatch}, and {@link BooleanDomain} operations. */
export interface BooleanOptions {
  /** Boolean operation when invoking a generic boolean call. */
  op?: BooleanOp;
  /** Exact topological arrangement (`"manifold"`, default) or volumetric Marching Cubes fallback (`"bvhSdf"`, `"fhEdt"`). */
  method?: BooleanMethod;
  /**
   * Coplanar facet snap/classification tolerance, in the units of the mesh
   * the result replaces (before its placement's scale); in world units for
   * {@link Scene.booleanBatch}.
   */
  coplanarTolerance?: number;
  /** Collapse needle/sliver triangles created along cut seams (default `true`). */
  snapSlivers?: boolean;
  /**
   * Voxel pitch for `"bvhSdf"` / `"fhEdt"` volumetric fallback (defaults to
   * automatic pitch), in the same units as `coplanarTolerance`. The voxels lie
   * along the axes of the mesh the result replaces, or the world's for
   * {@link Scene.booleanBatch}.
   */
  voxelPitch?: number;
  /** Optional target triangle budget for post-boolean simplification. */
  maxTriangles?: number;
}

/** A node of an N-ary CSG boolean tree over meshes or mesh indices. */
export type CsgNode =
  | { kind: "leaf"; meshIndex: number }
  | { kind: "leaf"; mesh: MeshHandle }
  | { kind: "op"; op: BooleanOp; left: CsgNode; right: CsgNode };

/** Options for conforming polyline imprinting and closed-curve trimming via {@link Scene.trimByCurve}. */
export interface TrimCurveOptions {
  /** World-space polyline vertices to imprint onto the mesh surface, all on one component of it. */
  points: readonly Readonly<Vec3>[];
  /** Treat the curve as a closed loop and delete one side of it from its component (default `false`). */
  closed?: boolean;
  /**
   * When `closed` is `true`, delete the inside of the loop (`true`, default) or
   * its outside (`false`), as {@link Scene.trimByCurve} tells them apart.
   */
  deleteInside?: boolean;
  /** Snap tolerance in world units (`0` / omitted chooses automatically). */
  snapTolerance?: number;
}

/**
 * What {@link Scene.trimByCurve} changed.
 *
 * Imprinting the curve replaces the triangles it crosses with smaller ones on
 * the same surface; deleting a side of a loop takes surface away. Either way
 * the mesh has `trianglesAdded - trianglesRemoved` more triangles than before,
 * so those two do not tell a cut from an imprint. `removedArea` and
 * `cutTriangles` do: both are `0` when nothing was cut away (an open curve, or
 * a loop that separates nothing, such as one around a torus's tube).
 */
export interface TrimReport {
  /** Handle of the trimmed mesh (`kept`). */
  kept: MeshHandle;
  /** Triangles the mesh did not have before: the pieces left of the triangles the curve split. */
  trianglesAdded: number;
  /**
   * Triangles the mesh no longer has, replaced by the imprint or cut away:
   * `imprintTriangles + cutTriangles`.
   */
  trianglesRemoved: number;
  /** Of those, the ones replaced with smaller triangles that all stayed: none of their surface is gone. */
  imprintTriangles: number;
  /** Of those, the ones that lost surface, in whole or in part. */
  cutTriangles: number;
  /** The area of the surface taken away, in world units squared. */
  removedArea: number;
  /** New vertices along the curve. */
  verticesAdded: number;
  /** Distinct mesh edges along the curve. */
  seamEdges: number;
}

/** Options for printability overhang inspection via {@link Scene.overhangs}. */
export interface OverhangOptions {
  /** Build direction vector in world coordinates (defaults to `[0, 0, 1]`). */
  buildDirection?: Readonly<Vec3>;
  /** Critical overhang angle from horizontal in degrees (defaults to `45`). */
  criticalAngleDeg?: number;
}

/** Overhang report and per-vertex overhang angles returned by {@link Scene.overhangs}. */
export interface OverhangReport {
  totalSupportArea: number;
  overhangFaceCount: number;
  maxOverhangAngleDeg: number;
  /** Per-vertex overhang angles in degrees, aligned with `views(mesh).positions()` slots. */
  vertexAnglesDeg: Float32Array;
}

/** Element quality metric evaluated by {@link Scene.triangleQuality}. */
export type QualityMetric = "radiusRatio" | "minAngleDeg" | "aspectRatio";

/** Options for {@link Scene.triangleQuality}. */
export interface TriangleQualityOptions {
  metric?: QualityMetric;
  /** Threshold below (or above for `"aspectRatio"`) which a live triangle counts as a sliver. */
  sliverThreshold?: number;
}

/** Triangle quality report and per-vertex worst-incident quality returned by {@link Scene.triangleQuality}. */
export interface QualityReport {
  min: number;
  max: number;
  mean: number;
  sliverTriangleCount: number;
  liveTriangleCount: number;
  /** Worst incident triangle quality per vertex slot, aligned with `views(mesh).positions()`. */
  vertexQuality: Float32Array;
}

/** Options for Hausdorff / signed mesh deviation inspection via {@link Scene.meshDeviation}. */
export interface DeviationOptions {
  /** Return signed deviations using target normals (`false` = unsigned Euclidean distance, default). */
  signed?: boolean;
  /** Optional maximum search distance cutoff in world units. */
  maxDistance?: number;
}

/** Mesh-to-mesh deviation statistics and per-vertex deviations returned by {@link Scene.meshDeviation}. */
export interface DeviationStats {
  min: number;
  max: number;
  mean: number;
  rms: number;
  p95: number;
  sampleCount: number;
  /** Per-vertex deviations in world units, aligned with `views(source).positions()` slots. */
  vertexDeviations: Float32Array;
}

/** Algorithm used by {@link Scene.geodesicDistances}. */
export type GeodesicMethod = "dijkstra" | "heatMethod";

/** Options for surface geodesic distance evaluation via {@link Scene.geodesicDistances}. */
export interface GeodesicOptions {
  /**
   * `"dijkstra"` (fast graph distance, default) or `"heatMethod"` (Crane PDE
   * diffusion); `inspect.geodesicDistances` says how far off each is.
   */
  method?: GeodesicMethod;
  /** Optional maximum distance cutoff in world units. */
  maxDistance?: number;
  /**
   * Dimensionless time-step scale `m` (`t = m * h^2`) for `"heatMethod"`,
   * where `h` is the mean edge length, or `sqrt(area / 2000)` where that is
   * smaller.
   */
  timeStepScale?: number;
  /**
   * Cancels the query: its promise rejects with the signal's reason at once,
   * and a `WorkerScene`'s Worker stops computing at the query's next step. A
   * `Scene` computes in one call, so there the signal only counts when it is
   * aborted already: the call then throws its reason.
   */
  signal?: AbortSignal;
}

/** Sample point along an intrinsic surface shortest path. */
export interface SurfacePathPoint {
  /** World-space position on the surface, as precise as the mesh's local positions wherever it is. */
  position: Vec3;
  /** Triangle slot index containing this point. */
  triangle: number;
  /** Barycentric coordinates `[u, v, w]` inside `triangle`. */
  barycentric: Vec3;
}

/** Options for {@link Scene.shortestSurfacePath}. */
export interface SurfacePathOptions extends GeodesicOptions {
  /** Precomputed geodesic distances from {@link Scene.geodesicDistances}. */
  distances?: Float32Array;
}

/** Corresponding world-space landmark pair `(source, target)` for {@link Scene.alignByLandmarks}. */
export interface LandmarkPair {
  source: Readonly<Vec3>;
  target: Readonly<Vec3>;
}

/** Result of N-point Umeyama landmark SVD alignment via {@link Scene.alignByLandmarks}. */
export interface LandmarkAlignment {
  placement: Placement;
  scale: number;
  rmse: number;
}

/** Coarse pre-alignment strategy for {@link Scene.registerMultistage}. */
export type CoarseAlignMethod = "none" | "pcaCentroid" | "orientedBoundingBox";

/** Fine ICP error metric for {@link Scene.registerMultistage}. */
export type IcpObjective = "pointToPoint" | "pointToPlane" | "symmetricNormal";

/** Options for multi-stage coarse + ICP registration via {@link Scene.registerMultistage}. */
export interface RegistrationOptions {
  coarseMethod?: CoarseAlignMethod;
  objective?: IcpObjective;
  maxIterations?: number;
  tolerance?: number;
  overlap?: number;
  maxDistance?: number;
  targetRmse?: number;
  sampleCount?: number;
  andersonWindow?: number;
}

/** Result of {@link Scene.registerMultistage}. */
export interface RegistrationReport {
  placement: Placement;
  /** Column-major 4x4 transform matrix applied to `moving`. */
  transform: number[];
  finalRmse: number;
  iterations: number;
  status: RegisterStatus;
  converged: boolean;
}

/** Symmetry plane result of {@link Scene.detectSymmetryPlane}. */
export interface SymmetryPlaneReport {
  planeNormal: Vec3;
  planePoint: Vec3;
  symmetryErrorRms: number;
  symmetryScore: number;
}

/** Continuity mode across boundary seam edges for {@link Scene.fillHoleContinuity} (#210). */
export type FillContinuity = "flat" | "tangent" | "curvature";

/** Options for {@link Scene.fillHoleContinuity} and {@link Scene.fillAllHolesContinuity} (#210). */
export interface FillHolesContinuityOptions {
  /** Continuity mode (`"curvature"` by default). */
  continuity?: FillContinuity;
  /** Maximum boundary loop perimeter to fill (unbounded when unset). */
  maxHolePerimeter?: number;
  /** Maximum boundary vertex count to fill (unbounded when unset). */
  maxHoleVertices?: number;
  /** Refine and fair the interior patch (`true` by default). */
  refinePatch?: boolean;
  /** Iterative relaxation rounds during refinement (`1` by default). */
  smoothIterations?: number;
  /** Detect and merge nested island loops enclosed inside the hole (`true` by default). */
  detectIslands?: boolean;
}

/** Result statistics returned by continuity hole filling (#210). */
export interface FillContinuityStats {
  loopIndex: number;
  filledVertices: number;
  filledTriangles: number;
  perimeter: number;
  maxDihedralAngleDeg: number;
  continuity: FillContinuity;
  islandLoopsMerged: number;
  converged: boolean;
}

/** Options for {@link Scene.bridgePartialArcs} (#210). */
export interface PartialBridgeOptions {
  /** Index of the first boundary loop (`0` by default; overridden when `loopA` vertices are provided). */
  loopAIndex?: number;
  /** Inclusive-start vertex index pair `[start, end]` along loop A (`[0, 1]` by default). */
  arcARange?: readonly [number, number];
  /** Index of the second boundary loop (`0` by default; overridden when `loopB` vertices are provided). */
  loopBIndex?: number;
  /** Inclusive-start vertex index pair `[start, end]` along loop B (`[2, 3]` by default). */
  arcBRange?: readonly [number, number];
  /** Cyclic offset applied when pairing `arcB` vertices (`0` by default). */
  twistOffset?: number;
  /** Explicit grid subdivisions across the bridge (auto-matched when omitted). */
  subdivisions?: number;
}

/** Result statistics returned by {@link Scene.bridgePartialArcs} (#210). */
export interface BridgeStats {
  trianglesAdded: number;
  verticesAdded: number;
  resultingLoops: number;
  arcAVertices: number;
  arcBVertices: number;
}

/** Dynamic topology detail policy (#212). */
export type DyntopoMode = "split-collapse" | "split-only" | "brush-relative" | "constant-detail";

/** Configuration for localized dynamic topology remeshing (#212). */
export interface DyntopoOptions {
  /** Detail sizing and split/collapse mode (`"split-collapse"` by default). */
  mode?: DyntopoMode;
  /** Target edge length in local units (or brush radius multiplier for `"brush-relative"`). */
  detailSize?: number;
  /** Collapse threshold multiplier relative to `detailSize` (`0.4` by default). */
  minDetailRatio?: number;
  /** Split threshold multiplier relative to `detailSize` (`1.33` by default). */
  maxDetailRatio?: number;
  /** Equalize vertex valence via Delaunay/valence interior edge flips (`true` by default). */
  equalizeValence?: boolean;
  /** Apply tangential relaxation inside the ROI (`false` by default). */
  smoothTangent?: boolean;
}

/** Topological delta returned by {@link Scene.applyDyntopo} (#212). */
export interface DyntopoReport {
  splits: number;
  collapses: number;
  flips: number;
  smoothed: number;
  createdVertices: Uint32Array;
  removedVertices: Uint32Array;
}

/** Combined brush and dynamic topology report returned by {@link Scene.dyntopoDab} (#212). */
export interface DyntopoDabReport extends DyntopoReport {
  moved: number;
  maxDisplacement: number;
}

/** Sculpt brush ops that operate over a localized brush sphere and support Dyntopo. */
export type SculptBrushOp = Extract<
  SculptOp,
  { op: "inflate" | "smooth" | "relax" | "grab" | "flatten" | "crease" | "clay" | "twist" }
>;

/**
 * The standard cleanup pipeline for {@link Scene.repair}: weld, remove
 * degenerate, orient, remove small components, fill holes, as one transaction.
 * The library owns the order; an option left out takes the library's default.
 */
export interface AutoRepairRequest {
  kind: "auto";
  /** Domain preset configuring stages and defaults. Defaults to `"general"`. */
  preset?: AutoRepairPreset;
  /** Optional self-intersection resolution override for this run. */
  selfIntersectionMode?: SelfIntersectionMode;
  /** Voxel spacing in mesh units for volumetric healing (`"voxelHeal"` or `"print3d"` fallback). */
  voxelSize?: number;
  /** Maximum voxel count (`>= 64`) for volumetric healing. Defaults to `16_777_216`. */
  maxVoxels?: number;
  /** Vertices at most this far apart are welded, in mesh units. Default depends on `preset` (`1e-5` for `"general"`). */
  weldTolerance?: number;
  /** Components with fewer triangles are removed; the largest always stays. Default depends on `preset` (`500` for `"general"`). */
  minTriangles?: number;
  /** Fill only holes with at most this many edges; `Infinity` fills any size (`"cadImport"` preserves open boundaries unless finite). Default depends on `preset` (`64` for `"general"`). */
  maxEdges?: number;
  /** Refine and fair each fill so it follows the surrounding curvature. Default `true`. */
  fair?: boolean;
}

/**
 * What an {@link AutoRepairRequest} did, one report per stage, keyed by the
 * stage's {@link RepairOp} name. The keys iterate in the order the stages ran.
 */
export interface AutoRepairReport {
  weld: WeldReport;
  removeDegenerate: DegenerateReport;
  orient: OrientReport;
  removeSmallComponents: RemoveReport;
  fillHoles: FillReport;
  makeManifold?: ManifoldReport;
  cleanupSlivers?: SliverReport;
  resolveSelfIntersections?: SelfIntersectReport;
}

/** The report of a {@link SculptOp}. */
export type SculptReport =
  | InflateReport
  | SmoothReport
  | RelaxReport
  | GrabReport
  | FlattenReport
  | CreaseReport
  | ClayReport
  | TwistReport
  | CaptureStrokeReport
  | CaptureRestReport
  | StretchReport
  | RemeshReport;

/** The report type of a sculpt op. */
export type SculptReportOf<O extends SculptOp> = O extends { op: "inflate" }
  ? InflateReport
  : O extends { op: "smooth" }
    ? SmoothReport
    : O extends { op: "relax" }
      ? RelaxReport
      : O extends { op: "grab" }
        ? GrabReport
        : O extends { op: "flatten" }
          ? FlattenReport
          : O extends { op: "crease" }
            ? CreaseReport
            : O extends { op: "clay" }
              ? ClayReport
              : O extends { op: "twist" }
                ? TwistReport
                : O extends { op: "captureStrokeState" }
                  ? CaptureStrokeReport
                  : O extends { op: "captureRestSizes" }
                    ? CaptureRestReport
                    : O extends { op: "splitStretched" }
                      ? StretchReport
                      : O extends { op: "remesh" }
                        ? RemeshReport
                        : SculptReport;

/** The report of a {@link RepairOp}. */
export type RepairReport =
  | SculptReport
  | WeldReport
  | DegenerateReport
  | RemoveReport
  | OrientReport
  | FillReport
  | BridgeReport
  | OffsetReport
  | ShellReport
  | SimplifyReport
  | SurfaceRemeshReport
  | SubdivideReport
  | ManifoldReport
  | SelfIntersectReport
  | SliverReport;

/** The report type of a repair op. */
export type RepairReportOf<O extends RepairOp> = O extends { op: "weld" }
  ? WeldReport
  : O extends { op: "removeDegenerate" }
    ? DegenerateReport
    : O extends { op: "removeSmallComponents" }
      ? RemoveReport
      : O extends { op: "orient" }
        ? OrientReport
        : O extends { op: "makeManifold" }
          ? ManifoldReport
          : O extends { op: "resolveSelfIntersections" }
            ? SelfIntersectReport
            : O extends { op: "cleanupSlivers" }
              ? SliverReport
              : O extends { op: "fillHoles" }
          ? FillReport
          : O extends { op: "inflate" }
            ? InflateReport
            : O extends { op: "smooth" }
              ? SmoothReport
              : O extends { op: "remesh" }
                ? RemeshReport
                : O extends { op: "bridgeLoops" }
                  ? BridgeReport
                  : O extends { op: "grab" }
                    ? GrabReport
                    : O extends { op: "relax" }
                      ? RelaxReport
                      : O extends { op: "flatten" }
                        ? FlattenReport
                        : O extends { op: "crease" }
                          ? CreaseReport
                          : O extends { op: "clay" }
                            ? ClayReport
                            : O extends { op: "twist" }
                              ? TwistReport
                              : O extends { op: "captureStrokeState" }
                                ? CaptureStrokeReport
                                : O extends { op: "offset" }
                                  ? OffsetReport
                                  : O extends { op: "shell" }
                                    ? ShellReport
                                    : O extends { op: "simplify" }
                                      ? SimplifyReport
                                      : O extends { op: "remeshSurface" }
                                        ? SurfaceRemeshReport
                                        : O extends { op: "subdivide" }
                                          ? SubdivideReport
                                          : O extends { op: "splitStretched" }
                                            ? StretchReport
                                            : O extends { op: "captureRestSizes" }
                                              ? CaptureRestReport
                                              : RepairReport;

