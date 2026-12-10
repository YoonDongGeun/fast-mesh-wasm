// Binary wire encoders and decoders bridging `Scene` options/ops/reports
// to the flat typed-array ABI of `WasmScene`. Free of WebAssembly glue.
import type { Indices, Positions64, UpdateMode, Vec3 } from "./api.js";
import { FastMeshError } from "./core.js";
import { FILL_CONTINUITY_FROM_CODE } from "./options.js";
import type {
  Analysis,
  AutoRepairPreset,
  AutoRepairReport,
  AutoRepairRequest,
  BoundaryLoop,
  ClayProfile,
  DyntopoReport,
  EditOp,
  EditRef,
  FillContinuityStats,
  FlattenMode,
  GrabMethod,
  InflateMethod,
  LoopId,
  MeshComponent,
  RegisterNotApplied,
  RegisterStatus,
  RepairOp,
  RepairReport,
  SelfIntersectionMode,
  SignMode,
  SmoothMethod,
  SurfaceFilter,
  SurfaceRemeshMode,
  Symmetry,
  TwistMethod,
  VertexProtection,
} from "./scene-types.js";

/** The repair list's prefix code for a {@link VertexProtection}. */
export const PROTECT_CODE = 32;
/** The repair list's prefix code for {@link Symmetry} and {@link SurfaceFilter}. */
export const BRUSH_MODIFIERS_CODE = 33;

export const MODES: Record<UpdateMode, number> = { eager: 0, lazy: 1, manual: 2 };
export const MODE_NAMES: readonly UpdateMode[] = ["eager", "lazy", "manual"];

export function modeCode(mode: UpdateMode): number {
  if (!Object.hasOwn(MODES, mode)) {
    throw invalid('mode must be "eager", "lazy" or "manual"');
  }
  return MODES[mode];
}

export const CULLS = { none: 0, back: 1, front: 2 } as const;
export const SIGNS: Record<SignMode, number> = { auto: 0, pseudonormal: 1, winding: 2 };

/** The code of a string option in `table`, or `INVALID_ARGUMENT` naming `what`. */
export function codeIn(table: Record<string, number>, value: string, what: string): number {
  if (!Object.hasOwn(table, value)) {
    throw invalid(`${what} must be one of ${Object.keys(table).join(", ")}`);
  }
  return table[value];
}

/** Three numbers of a flat result, from `at`. */
export function vec3At(a: Float64Array, at: number): Vec3 {
  return [a[at], a[at + 1], a[at + 2]];
}

export function invalid(message: string): FastMeshError {
  return new FastMeshError("INVALID_ARGUMENT", message);
}

/**
 * The stretch of a column-major 4x4's linear part, a rotation and a uniform
 * scale: the cube root of its determinant. World-space brush radii divide by
 * it.
 */
export function meanStretch(m: Float64Array): number {
  const det =
    m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
  const s = Math.cbrt(Math.abs(det));
  if (s === 0 || !Number.isFinite(s)) {
    throw invalid("the mesh placement is not invertible");
  }
  return s;
}

export const U32_LIMIT = 2 ** 32;
const EDIT_CODES = {
  setPositions: 0,
  addVertices: 1,
  addTriangles: 2,
  removeTriangles: 3,
  removeVertices: 4,
  setUvs: 5,
} as const;

/** An id list as the binding's `n, r, ids..., (slot, op, i)...`; see `crate::edit`. */
export function encodeIds(list: unknown, what: string, words: ArrayLike<number>[]): void {
  if (list instanceof Uint32Array) {
    words.push([list.length, 0], list);
    return;
  }
  if (!Array.isArray(list)) {
    throw invalid(`${what} must be a Uint32Array or an array`);
  }
  const ids: number[] = new Array(list.length);
  const refs: number[] = [];
  // An index loop, not forEach: a hole in a sparse array reads as `undefined`
  // here and is rejected, where forEach would skip it and leave the id unset.
  for (let slot = 0; slot < list.length; slot++) {
    const x: unknown = list[slot];
    if (typeof x === "number") {
      if (!Number.isInteger(x) || x < 0 || x >= U32_LIMIT) {
        throw new FastMeshError("INVALID_INDEX", `${what}: ${x} is not an id`);
      }
      ids[slot] = x;
      continue;
    }
    const ref = (x as EditRef | null)?.ref;
    if (!Array.isArray(ref) || ref.length !== 2) {
      throw invalid(`${what} must hold ids or { ref: [opIndex, i] }`);
    }
    for (const r of ref) {
      if (!Number.isInteger(r) || r < 0 || r >= U32_LIMIT) {
        throw new FastMeshError("INVALID_INDEX", `${what}: ref [${ref.join(", ")}] is out of range`);
      }
    }
    ids[slot] = 0;
    refs.push(slot, ref[0], ref[1]);
  }
  words.push([list.length, refs.length / 3], ids, refs);
}

/** World positions of an op, checked to be `3 · count` long (any count when `count` is undefined). */
export function opPositions(positions: Positions64, count: number | undefined, what: string): Float64Array {
  const p = toFloat64(positions ?? []);
  if (p.length % 3 !== 0 || (count !== undefined && p.length !== 3 * count)) {
    throw invalid(`${what}: positions need 3 values per vertex`);
  }
  return p;
}

/** An edit op list as the binding's `(ops, values)`; see `crate::edit` in the Rust crate. */
export function encodeEdit(ops: readonly EditOp[]): { words: Uint32Array; values: Float64Array } {
  if (!Array.isArray(ops)) {
    throw invalid("ops must be an array");
  }
  const words: ArrayLike<number>[] = [];
  const values: Float64Array[] = [];
  ops.forEach((o, k) => {
    const what = `op ${k}`;
    const code = codeIn(EDIT_CODES, o?.op, `${what}: op`);
    words.push([code]);
    switch (o.op) {
      case "setPositions": {
        encodeIds(o.vertices, `${what}: vertices`, words);
        values.push(opPositions(o.positions, o.vertices?.length, what));
        break;
      }
      case "addVertices": {
        const p = opPositions(o.positions, undefined, what);
        words.push([p.length / 3]);
        values.push(p);
        break;
      }
      case "addTriangles":
        encodeIds(o.triangles, `${what}: triangles`, words);
        break;
      case "removeTriangles":
        encodeIds(o.triangles, `${what}: triangles`, words);
        break;
      case "removeVertices":
        encodeIds(o.vertices, `${what}: vertices`, words);
        break;
      case "setUvs": {
        encodeIds(o.vertices, `${what}: vertices`, words);
        const uvs = Float64Array.from(o.uvs ?? []);
        if (uvs.length !== 2 * o.vertices.length) {
          throw invalid(`${what}: uvs need 2 values per vertex`);
        }
        values.push(uvs);
        break;
      }
    }
  });
  const out = new Uint32Array(words.reduce((n, w) => n + w.length, 0));
  let at = 0;
  for (const w of words) {
    out.set(w, at);
    at += w.length;
  }
  const flat = new Float64Array(values.reduce((n, v) => n + v.length, 0));
  at = 0;
  for (const v of values) {
    flat.set(v, at);
    at += v.length;
  }
  return { words: out, values: flat };
}

const REPAIR_CODES = {
  weld: 0,
  removeDegenerate: 1,
  removeSmallComponents: 2,
  orient: 3,
  fillHoles: 4,
  inflate: 5,
  smooth: 6,
  remesh: 7,
  bridgeLoops: 8,
  grab: 9,
  relax: 10,
  offset: 11,
  shell: 12,
  simplify: 28,
  subdivide: 14,
  splitStretched: 16,
  captureRestSizes: 17,
  captureStrokeState: 18,
  flatten: 19,
  crease: 20,
  clay: 21,
  twist: 22,
  makeManifold: 23,
  resolveSelfIntersections: 24,
  cleanupSlivers: 25,
  remeshSurface: 27,
} as const;

/** The op code of a legacy {@link AutoRepairRequest}; see `crate::edit` in the Rust crate. */
export const AUTO_REPAIR_CODE = 15;
/** The op code of an extended preset {@link AutoRepairRequest}; see `crate::edit` in the Rust crate. */
export const AUTO_REPAIR_PRESET_CODE = 26;

const AUTO_STAGE_OPS: Record<number, RepairOp["op"]> = {
  0: "weld",
  1: "removeDegenerate",
  2: "removeSmallComponents",
  3: "orient",
  4: "fillHoles",
  23: "makeManifold",
  24: "resolveSelfIntersections",
  25: "cleanupSlivers",
};

export const PRESET_CODES: Record<AutoRepairPreset, number> = {
  general: 0,
  scan3d: 1,
  print3d: 2,
  cadImport: 3,
};

const SELF_INTERSECTION_MODES: readonly SelfIntersectionMode[] = [
  "none",
  "deleteAndFill",
  "cutAndStitch",
  "voxelHeal",
];

export const SELF_INTERSECTION_MODE_CODES: Record<SelfIntersectionMode, number> = {
  none: 0,
  deleteAndFill: 1,
  cutAndStitch: 2,
  voxelHeal: 3,
};

const FALLOFF_CODES = { linear: 0, smooth: 1 } as const;
const INFLATE_METHOD_CODES: Record<InflateMethod, number> = {
  vertexNormal: 0,
  averageNormal: 1,
  strokeNormal: 2,
};
const SMOOTH_METHOD_CODES: Record<SmoothMethod, number> = {
  taubin: 0,
  laplacian: 1,
  hcLaplacian: 2,
  cotangent: 3,
};
const GRAB_METHOD_CODES: Record<GrabMethod, number> = {
  sphere: 0,
  geodesic: 1,
  kelvinlet: 2,
};
const FLATTEN_MODE_CODES: Record<FlattenMode, number> = {
  both: 0,
  peaks: 1,
  valleys: 2,
};
const CLAY_PROFILE_CODES: Record<ClayProfile, number> = {
  round: 0,
  strips: 1,
};
const TWIST_METHOD_CODES: Record<TwistMethod, number> = {
  vortex: 0,
  kelvinlet: 1,
};
const OFFSET_ALGORITHM_CODES = { normal: 0, fhEdt: 1, bvhSdf: 2 } as const;
const SUBDIVIDE_METHOD_CODES = { loop: 0 } as const;
const SURFACE_REMESH_MODE_CODES: Record<SurfaceRemeshMode, number> = {
  isotropic: 0,
  adaptive: 1,
};

/** An optional number for the binding: NaN when unset; an explicit NaN is rejected. */
/** The `status` codes of `WasmScene.register`, in order. */
export const REGISTER_STATUSES: readonly RegisterStatus[] = [
  "converged",
  "maxIterations",
  "underconstrained",
  "tooFewCorrespondences",
  "diverged",
];

/** The `not applied` codes of `WasmScene.register`, in order. */
export const REGISTER_NOT_APPLIED: readonly (RegisterNotApplied | null)[] = [
  null,
  "notRequested",
  "notConverged",
  "rmseAboveLimit",
  "tooFewInliers",
];

export function optional(v: number | undefined, what: string): number {
  if (v === undefined) {
    return Number.NaN;
  }
  if (typeof v !== "number" || Number.isNaN(v)) {
    throw invalid(`${what} must be a number`);
  }
  return v;
}

export function flagOf(v: boolean | undefined, fallback: boolean): number {
  return (v ?? fallback) ? 1 : 0;
}

export function optVoxelSize(v: number | undefined): number {
  if (v === undefined) {
    return Number.NaN;
  }
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
    throw invalid("voxelSize must be positive and finite");
  }
  return v;
}

export function optMaxVoxels(v: number | undefined): number {
  if (v === undefined) {
    return Number.NaN;
  }
  if (typeof v !== "number" || !Number.isInteger(v) || v < 64 || v > Number.MAX_SAFE_INTEGER) {
    throw invalid("maxVoxels must be an integer of at least 64");
  }
  return v;
}

/** A brush center as 3 values; anything else is `INVALID_ARGUMENT`. */
export function centerOf(center: Readonly<Vec3>, values: number[]): void {
  const c = center as readonly number[] | undefined;
  if (c?.length !== 3 || ![c[0], c[1], c[2]].every(Number.isFinite)) {
    throw invalid("center must be 3 finite numbers");
  }
  values.push(c[0], c[1], c[2]);
}

/** A loop id as the binding's `minVertex, len, hash low, hash high`. */
export function encodeLoopId(id: LoopId, out: number[]): void {
  const { minVertex, len, hash } = id ?? ({} as LoopId);
  if (typeof hash !== "bigint" || hash < 0n || hash >= 1n << 64n) {
    throw invalid("a loop id's hash must be a bigint in 0..2^64");
  }
  for (const v of [minVertex, len]) {
    if (!Number.isInteger(v) || v < 0 || v >= U32_LIMIT) {
      throw invalid("a loop id's minVertex and len must be u32 integers");
    }
  }
  out.push(minVertex, len, Number(hash & 0xffffffffn), Number(hash >> 32n));
}

export function isAutoRepair(op: RepairOp | readonly RepairOp[] | AutoRepairRequest): op is AutoRepairRequest {
  return (op as AutoRepairRequest | undefined)?.kind === "auto";
}

export function optionalVec3(v: Readonly<Vec3> | undefined, what: string, values: number[]): void {
  if (v === undefined) {
    values.push(0, 0, 0, 0);
    return;
  }
  const c = v as readonly number[];
  if (c?.length !== 3 || ![c[0], c[1], c[2]].every((x) => typeof x === "number" && Number.isFinite(x))) {
    throw invalid(`${what} must be 3 finite numbers`);
  }
  values.push(1, c[0], c[1], c[2]);
}

/** The prefix that wraps the op after it in a {@link VertexProtection}; see `crate::edit` in the Rust crate. */
export function encodeProtect(protect: VertexProtection, values: number[]): void {
  const { vertices, weights, band } = protect;
  if (vertices?.length === undefined) {
    throw invalid("protect.vertices must be an array of vertex ids");
  }
  const n = vertices.length;
  if (weights !== undefined && weights.length !== n) {
    throw invalid("protect.weights must have one weight per vertex");
  }
  values.push(PROTECT_CODE, n, optional(band, "protect.band"));
  for (let k = 0; k < n; k++) {
    values.push(vertices[k]);
  }
  for (let k = 0; k < n; k++) {
    values.push(weights === undefined ? 0 : weights[k]);
  }
}

/** Encodes prefix `33` (`brushModifiers`: symmetry + surface filter) before a brush op. */
export function encodeBrushModifiers(
  symmetry: Symmetry | undefined,
  filter: SurfaceFilter | undefined,
  values: number[],
): void {
  if (symmetry === undefined && filter === undefined) {
    return;
  }
  let symMask = 0;
  if (symmetry !== undefined) {
    if (typeof symmetry !== "object" || symmetry === null) {
      throw invalid("symmetry must be an object");
    }
    if (symmetry.x) symMask |= 1;
    if (symmetry.y) symMask |= 2;
    if (symmetry.z) symMask |= 4;
  }
  let filterKind = 0;
  let p0 = Number.NaN;
  let p1 = Number.NaN;
  let normal: Readonly<Vec3> | undefined;
  if (filter !== undefined) {
    if (typeof filter !== "object" || filter === null) {
      throw invalid("filter must be an object");
    }
    switch (filter.kind) {
      case "none":
        break;
      case "peaksOnly":
      case "valleysOnly":
        filterKind = filter.kind === "peaksOnly" ? 1 : 2;
        p0 = optional(filter.threshold, "filter.threshold");
        p1 = optional(filter.contrast, "filter.contrast");
        break;
      case "normalAngle":
        filterKind = 3;
        p0 = optional(filter.maxAngleDeg, "filter.maxAngleDeg");
        normal = filter.normal;
        break;
      default:
        throw invalid('filter.kind must be "none", "peaksOnly", "valleysOnly" or "normalAngle"');
    }
  }
  values.push(BRUSH_MODIFIERS_CODE, symMask, filterKind, p0, p1);
  optionalVec3(normal, "filter.normal", values);
}

/** A repair op list as the binding's `(ops, loops)`; see `crate::edit` in the Rust crate. */
export function encodeRepair(ops: readonly RepairOp[]): { values: Float64Array; loops: Uint32Array } {
  const values: number[] = [];
  const loops: number[] = [];
  for (const o of ops) {
    const code = codeIn(REPAIR_CODES, o?.op, "repair op");
    const protect = (o as { protect?: VertexProtection } | undefined)?.protect;
    if (protect !== undefined) {
      encodeProtect(protect, values);
    }
    const symmetry = (o as { symmetry?: Symmetry } | undefined)?.symmetry;
    const filter = (o as { filter?: SurfaceFilter } | undefined)?.filter;
    encodeBrushModifiers(symmetry, filter, values);
    values.push(code);
    switch (o.op) {
      case "weld":
        values.push(optional(o.tolerance, "tolerance"));
        break;
      case "removeDegenerate":
        values.push(optional(o.areaEpsilon, "areaEpsilon"), flagOf(o.removeUnusedVertices, true));
        break;
      case "removeSmallComponents":
        values.push(
          optional(o.minTriangles, "minTriangles"),
          optional(o.minArea, "minArea"),
          flagOf(o.keepLargest, true),
          flagOf(o.keepCavities, true),
        );
        break;
      case "orient":
        break;
      case "fillHoles": {
        let count = Number.NaN;
        if (o.loops !== undefined) {
          if (!Array.isArray(o.loops)) {
            throw invalid("loops must be an array of loop ids");
          }
          count = o.loops.length;
          for (const id of o.loops) {
            encodeLoopId(id, loops);
          }
        }
        values.push(
          optional(o.maxEdges, "maxEdges"),
          optional(o.maxPerimeter, "maxPerimeter"),
          optional(o.maxArea, "maxArea"),
          count,
          flagOf(o.allowUnclean, false),
          flagOf(o.fair, true),
          optional(o.dpLimit, "dpLimit"),
          optional(o.maxDihedral, "maxDihedral"),
          optional(o.maxRefineVertices, "maxRefineVertices"),
        );
        break;
      }
      case "inflate":
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          codeIn(FALLOFF_CODES, o.falloff, "falloff"),
          optional(o.strength, "strength"),
          o.method === undefined ? Number.NaN : codeIn(INFLATE_METHOD_CODES, o.method, "inflate method"),
        );
        break;
      case "smooth":
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          codeIn(FALLOFF_CODES, o.falloff, "falloff"),
          optional(o.strength, "strength"),
          optional(o.cycles, "cycles"),
          o.method === undefined ? Number.NaN : codeIn(SMOOTH_METHOD_CODES, o.method, "smooth method"),
        );
        break;
      case "relax":
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          codeIn(FALLOFF_CODES, o.falloff, "falloff"),
          optional(o.strength, "strength"),
          optional(o.cycles, "cycles"),
        );
        break;
      case "remesh":
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          optional(o.targetLength, "targetLength"),
          optional(o.maxRounds, "maxRounds"),
          flagOf(o.splitOnly, false),
        );
        break;
      case "bridgeLoops": {
        if (!Array.isArray(o.loops) || o.loops.length !== 2) {
          throw invalid("loops must be an array of two loop ids");
        }
        values.push(optional(o.maxEdges, "maxEdges"));
        for (const id of o.loops) {
          encodeLoopId(id, loops);
        }
        break;
      }
      case "grab": {
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          codeIn(FALLOFF_CODES, o.falloff, "falloff"),
          optional(o.strength, "strength"),
        );
        const d = o.direction as readonly number[] | undefined;
        if (d?.length !== 3 || ![d[0], d[1], d[2]].every(Number.isFinite)) {
          throw invalid("direction must be 3 finite numbers");
        }
        values.push(
          d[0],
          d[1],
          d[2],
          o.method === undefined ? Number.NaN : codeIn(GRAB_METHOD_CODES, o.method, "grab method"),
          optional(o.poisson, "poisson"),
          flagOf(o.fromStroke, false),
          flagOf(o.adaptiveReach, false),
        );
        break;
      }
      case "flatten":
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          codeIn(FALLOFF_CODES, o.falloff, "falloff"),
          optional(o.strength, "strength"),
          o.mode === undefined ? Number.NaN : codeIn(FLATTEN_MODE_CODES, o.mode, "flatten mode"),
        );
        optionalVec3(o.planeOrigin, "planeOrigin", values);
        optionalVec3(o.planeNormal, "planeNormal", values);
        break;
      case "crease":
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          codeIn(FALLOFF_CODES, o.falloff, "falloff"),
          optional(o.strength, "strength"),
          optional(o.pinch, "pinch"),
        );
        break;
      case "clay":
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          codeIn(FALLOFF_CODES, o.falloff, "falloff"),
          optional(o.strength, "strength"),
          o.profile === undefined ? Number.NaN : codeIn(CLAY_PROFILE_CODES, o.profile, "clay profile"),
        );
        optionalVec3(o.tangent, "tangent", values);
        break;
      case "twist":
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          codeIn(FALLOFF_CODES, o.falloff, "falloff"),
          optional(o.strength, "strength"),
          o.method === undefined ? Number.NaN : codeIn(TWIST_METHOD_CODES, o.method, "twist method"),
        );
        optionalVec3(o.axis, "axis", values);
        break;
      case "offset": {
        const distance = optional(o.distance, "distance");
        const alg =
          o.algorithm === undefined
            ? Number.NaN
            : codeIn(OFFSET_ALGORITHM_CODES, o.algorithm, "algorithm");
        values.push(distance, alg, optVoxelSize(o.voxelSize), optMaxVoxels(o.maxVoxels));
        break;
      }
      case "shell":
        values.push(optional(o.thickness, "thickness"));
        break;
      case "simplify":
        if (
          o.targetTriangles === undefined &&
          o.targetRatio === undefined &&
          o.maxDeviation === undefined
        ) {
          throw invalid("simplify requires targetTriangles, targetRatio, or maxDeviation");
        }
        values.push(
          optional(o.targetTriangles, "targetTriangles"),
          optional(o.targetRatio, "targetRatio"),
          optional(o.maxDeviation, "maxDeviation"),
          flagOf(o.preserveBoundary, true),
          flagOf(o.preserveUvs, false),
          flagOf(o.lockCreases, false),
          optional(o.creaseAngleDeg, "creaseAngleDeg"),
          flagOf(o.preventNormalInversion, true),
        );
        break;
      case "remeshSurface":
        if (
          typeof o.targetEdgeLength !== "number" ||
          !Number.isFinite(o.targetEdgeLength) ||
          o.targetEdgeLength <= 0
        ) {
          throw invalid("targetEdgeLength must be positive and finite");
        }
        values.push(
          o.mode === undefined ? Number.NaN : codeIn(SURFACE_REMESH_MODE_CODES, o.mode, "mode"),
          o.targetEdgeLength,
          optional(o.minEdgeLength, "minEdgeLength"),
          optional(o.maxEdgeLength, "maxEdgeLength"),
          optional(o.iterations, "iterations"),
          optional(o.smoothStrength, "smoothStrength"),
          flagOf(o.projectToSurface, true),
          flagOf(o.lockBoundaries, true),
          flagOf(o.lockCreases, true),
          optional(o.creaseAngleDeg, "creaseAngleDeg"),
        );
        break;
      case "subdivide":
        values.push(
          o.method === undefined ? Number.NaN : codeIn(SUBDIVIDE_METHOD_CODES, o.method, "method"),
          optional(o.levels, "levels"),
        );
        break;
      case "splitStretched":
        centerOf(o.center, values);
        values.push(
          optional(o.radius, "radius"),
          optional(o.limit, "limit"),
          optional(o.maxSplits, "maxSplits"),
          flagOf(o.smooth, true),
          optional(o.sharpAngle, "sharpAngle"),
        );
        break;
      case "captureRestSizes":
      case "captureStrokeState":
        values.push(flagOf(o.onlyIfMissing, false));
        break;
      case "makeManifold":
        values.push(
          flagOf(o.removeDuplicates, true),
          flagOf(o.pruneFins, true),
          flagOf(o.splitNonManifoldEdges, true),
          flagOf(o.splitPinchVertices, true),
        );
        break;
      case "resolveSelfIntersections":
        values.push(
          o.mode === undefined ? Number.NaN : codeIn(SELF_INTERSECTION_MODE_CODES, o.mode, "mode"),
          optional(o.ringExpansion, "ringExpansion"),
          optVoxelSize(o.voxelSize),
          optMaxVoxels(o.maxVoxels),
          optional(o.maxHoleEdges, "maxHoleEdges"),
          flagOf(o.fair, true),
          optional(o.stitchTolerance, "stitchTolerance"),
        );
        break;
      case "cleanupSlivers":
        values.push(
          optional(o.maxAspectRatio, "maxAspectRatio"),
          optional(o.minAngleDeg, "minAngleDeg"),
          optional(o.maxAngleDeg, "maxAngleDeg"),
          optional(o.maxIterations, "maxIterations"),
        );
        break;
    }
  }
  return { values: Float64Array.from(values), loops: Uint32Array.from(loops) };
}

/** Reads a flat `f64` result front to back. */
export class Reader {
  at = 0;
  constructor(readonly data: Float64Array) {}

  next(): number {
    return this.data[this.at++];
  }

  flag(): boolean {
    return this.next() === 1;
  }

  /** `n` ids as a copy. */
  ids(n: number): Uint32Array {
    const out = Uint32Array.from(this.data.subarray(this.at, this.at + n));
    this.at += n;
    return out;
  }

  /** A count, then that many ids. */
  list(): Uint32Array {
    return this.ids(this.next());
  }

  loopId(): LoopId {
    const minVertex = this.next();
    const len = this.next();
    const lo = BigInt(this.next());
    const hi = BigInt(this.next());
    return { minVertex, len, hash: lo | (hi << 32n) };
  }

  /** A count, then that many items. */
  many<T>(item: () => T): T[] {
    const n = this.next();
    const out: T[] = [];
    for (let k = 0; k < n; k++) {
      out.push(item());
    }
    return out;
  }
}

const SKIP_REASONS = ["bounds", "unclean", "uvSeam"] as const;
const FAIL_REASONS = ["projectionFolds", "noValidTriangulation", "solver"] as const;
const WEIGHTS = [null, "cotangent", "uniform"] as const;

/** One op's report from a repair result; see `crate::edit` in the Rust crate. */
export function decodeReport(op: RepairOp["op"], r: Reader): RepairReport {
  switch (op) {
    case "weld":
      return { mergedVertices: r.next(), removedTriangles: r.next() };
    case "removeDegenerate":
      return { removedTriangles: r.next(), removedVertices: r.next() };
    case "removeSmallComponents":
      return { removedComponents: r.next(), removedTriangles: r.next(), removedVertices: r.next() };
    case "orient":
      return {
        flippedTriangles: r.next(),
        patches: r.next(),
        nonOrientablePatches: r.next(),
        flippedOutwardComponents: r.next(),
      };
    case "fillHoles":
      return {
        filled: r.many(() => ({
          id: r.loopId(),
          trianglesAdded: r.next(),
          verticesAdded: r.next(),
          converged: r.flag(),
          weights: WEIGHTS[r.next()],
          refineCapped: r.flag(),
        })),
        skipped: r.many(() => ({ id: r.loopId(), reason: SKIP_REASONS[r.next()] })),
        failed: r.many(() => ({ id: r.loopId(), reason: FAIL_REASONS[r.next()] })),
      };
    case "inflate":
    case "smooth":
    case "relax":
    case "grab":
    case "flatten":
    case "crease":
    case "clay":
    case "twist":
      return { moved: r.next(), maxDisplacement: r.next() };
    case "remesh":
      return { splits: r.next(), collapses: r.next(), flips: r.next(), rounds: r.next() };
    case "bridgeLoops":
      return { trianglesAdded: r.next() };
    case "offset":
      return {
        moved: r.next(),
        maxDisplacement: r.next(),
        degenerateRemoved: r.next(),
        verticesRemoved: r.next(),
        verticesAdded: r.next(),
        trianglesAdded: r.next(),
        trianglesRemoved: r.next(),
        voxelSize: r.next(),
        uvsDropped: r.flag(),
      };
    case "shell":
      return {
        verticesAdded: r.next(),
        trianglesAdded: r.next(),
        loopsClosed: r.next(),
        degenerateRemoved: r.next(),
        verticesRemoved: r.next(),
      };
    case "simplify":
      return {
        collapsed: r.next(),
        trianglesRemoved: r.next(),
        verticesRemoved: r.next(),
        maxDeviationAchieved: r.next(),
      };
    case "remeshSurface":
      return {
        initialTriangles: r.next(),
        finalTriangles: r.next(),
        splits: r.next(),
        collapses: r.next(),
        flips: r.next(),
        iterationsRun: r.next(),
        uvsDropped: r.flag(),
      };
    case "subdivide":
      return { verticesAdded: r.next(), trianglesAdded: r.next() };
    case "splitStretched":
    {
      const splits = r.next();
      const remaining = r.next();
      const vertices = new Uint32Array(3 * splits);
      for (let k = 0; k < vertices.length; k++) {
        vertices[k] = r.next();
      }
      return { splits, remaining, vertices };
    }
    case "captureRestSizes":
    case "captureStrokeState":
      return {};
    case "makeManifold":
      return {
        removedDuplicateTriangles: r.next(),
        prunedFinTriangles: r.next(),
        splitNonManifoldEdges: r.next(),
        splitPinchVertices: r.next(),
        verticesAdded: r.next(),
        removedVertices: r.next(),
      };
    case "resolveSelfIntersections":
      return {
        initialPairs: r.next(),
        remainingPairs: r.next(),
        removedTriangles: r.next(),
        addedTriangles: r.next(),
        modeUsed: SELF_INTERSECTION_MODES[r.next()],
        uvsDropped: r.flag(),
      };
    case "cleanupSlivers":
      return {
        collapsedNeedles: r.next(),
        flippedCaps: r.next(),
        removedDegenerate: r.next(),
        removedVertices: r.next(),
      };
  }
}

/** An auto repair's result, stage by stage in the order they ran; see `crate::edit` in the Rust crate. */
export function decodeAutoReport(r: Reader): AutoRepairReport {
  const stages: Partial<Record<RepairOp["op"], RepairReport>> = {};
  while (r.at < r.data.length) {
    const code = r.next();
    const op = AUTO_STAGE_OPS[code];
    if (op === undefined) {
      throw invalid(`unknown auto repair stage code ${code}`);
    }
    stages[op] = decodeReport(op, r);
  }
  return stages as unknown as AutoRepairReport;
}

/** An analysis result; see `encode_analysis` in the Rust crate. */
export function decodeAnalysis(r: Reader): Analysis {
  const loops = r.many(
    (): BoundaryLoop => ({
      id: r.loopId(),
      vertices: r.list(),
      perimeter: r.next(),
      area: r.next(),
      closed: r.flag(),
      clean: r.flag(),
    }),
  );
  const coincidentGroups = r.next();
  const coincident = r.many(() => r.list());
  const degenerate = r.next();
  const degenerateList = r.list();
  const duplicate = r.next();
  const duplicateList = r.list();
  const nonManifoldEdges = r.next();
  const nonManifoldEdgeList = r.many((): [number, number] => [r.next(), r.next()]);
  const nonManifoldVertices = r.list();
  const pinchVertices = r.list();
  const components = r.many(
    (): MeshComponent => ({ triangles: r.list(), area: r.next(), closed: r.flag(), cavity: r.flag() }),
  );
  const orientationConflicts = r.next();
  const si = r.next();
  return {
    loops,
    coincidentGroups,
    coincident,
    degenerate,
    degenerateList,
    duplicate,
    duplicateList,
    nonManifoldEdges,
    nonManifoldEdgeList,
    nonManifoldVertices,
    pinchVertices,
    components,
    orientationConflicts,
    selfIntersects: si < 0 ? null : si === 1,
  };
}

export function toFloat64(values: Positions64): Float64Array {
  return values instanceof Float64Array ? values : Float64Array.from(values);
}

export function toUint32(values: Indices): Uint32Array {
  return values instanceof Uint32Array ? values : Uint32Array.from(values);
}


export function decodeFillContinuityStats(raw: Float64Array): FillContinuityStats {
  return {
    loopIndex: raw[0],
    filledVertices: raw[1],
    filledTriangles: raw[2],
    perimeter: raw[3],
    maxDihedralAngleDeg: raw[4],
    continuity: FILL_CONTINUITY_FROM_CODE[raw[5]] ?? "curvature",
    islandLoopsMerged: raw[6],
    converged: raw[7] === 1,
  };
}

export function decodeDyntopoPatch(raw: Float64Array, offset: number): DyntopoReport {
  const newCount = raw[offset + 4];
  const removedCount = raw[offset + 5];
  const start = offset + 6;
  return {
    splits: raw[offset],
    collapses: raw[offset + 1],
    flips: raw[offset + 2],
    smoothed: raw[offset + 3],
    createdVertices: Uint32Array.from(raw.subarray(start, start + newCount)),
    removedVertices: Uint32Array.from(
      raw.subarray(start + newCount, start + newCount + removedCount),
    ),
  };
}

